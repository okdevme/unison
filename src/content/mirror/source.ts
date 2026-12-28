import type { Browser } from 'wxt/browser'
import type { VideoController } from '@/content/video/controller'
import type { Encoding, RawFormat, Size } from '@/core/pictures/encoding'
import type { BitmapFrame, RawFrame } from '@/core/pictures/frames'
import type { MirrorEvent, MirrorIssue, MirrorRequest } from '@/core/protocol'
import { keepAnimating } from '@/content/page-world/animation'
import { tapVideo } from '@/content/page-world/tap'
import { SubtitleReader } from '@/content/page/subtitles'
import { readCrossOrigin } from '@/content/video/cors'
import { LARGE_PIXELS } from '@/core/copy/retainer'
import { encodingFor, rankCodecs } from '@/core/pictures/encoding'
import { highBitrate } from '@/core/pictures/sdp'
import { tellClock } from './copy-clock'
import { FrameRelay, handToPlayer } from './frame-relay'
import { pollFrames, pollsFrames } from './poll-frames'
import { RawSender } from './raw-sender'

type Capturable = HTMLVideoElement & {
  captureStream?: () => MediaStream
  mozCaptureStream?: () => MediaStream
}

const FROZEN_CHECK_MS = 1000
/** The picture is already sized to what the player shows: WebRTC must not shrink it or drop frames on top. */
const KEEP_PICTURE = 'maintain-framerate-and-resolution'

/** Firefox's mozCaptureStream silences the element for good, so its capture is kept and played back instead. */
const firefoxCaptures = new WeakMap<HTMLVideoElement, MediaStream>()

/** The replay follows the element's volume: the capture itself is taken before it. */
function replayAudio(video: HTMLVideoElement, stream: MediaStream): void {
  const audio = new Audio()
  const sound = () => {
    audio.volume = video.volume
    audio.muted = video.muted
  }
  video.addEventListener('volumechange', sound)
  sound()
  const update = () => {
    audio.srcObject = new MediaStream(stream.getAudioTracks())
    audio.play().catch(() => {})
  }
  stream.addEventListener('addtrack', update)
  stream.addEventListener('removetrack', update)
  update()
}

/** Put the codecs this device encodes in hardware first: software encoders fall behind on large pictures. */
async function preferHardware(transceiver: RTCRtpTransceiver, size: Size): Promise<void> {
  const codecs = RTCRtpSender.getCapabilities?.('video')?.codecs
  if (!codecs || !transceiver.setCodecPreferences)
    return
  const hardware = new Set<RTCRtpCodec>()
  const { maxBitrate } = encodingFor(size, null)
  await Promise.all(codecs.map(async (codec) => {
    try {
      const info = await navigator.mediaCapabilities.encodingInfo({
        type: 'webrtc',
        video: {
          contentType: codec.sdpFmtpLine
            ? `${codec.mimeType};${codec.sdpFmtpLine}`
            : codec.mimeType,
          width: size.width,
          height: size.height,
          bitrate: maxBitrate,
          framerate: 60,
        },
      })
      if (info.powerEfficient)
        hardware.add(codec)
    }
    catch {
      // Not a video codec, or the browser can't tell.
    }
  }))
  try {
    transceiver.setCodecPreferences(rankCodecs(codecs, hardware))
  }
  catch {
    // Keep the browser's order.
  }
}

function capture(video: HTMLVideoElement): { stream: MediaStream, firefox: boolean } | MirrorIssue {
  const v = video as Capturable
  try {
    if (v.captureStream) {
      return {
        stream: v.captureStream(),
        firefox: false,
      }
    }
    if (v.mozCaptureStream) {
      let stream = firefoxCaptures.get(video)
      if (!stream) {
        stream = v.mozCaptureStream()
        firefoxCaptures.set(video, stream)
        replayAudio(video, stream)
      }
      return { stream, firefox: true }
    }
    return 'unsupported'
  }
  catch (error) {
    const name = (error as { name?: string } | null)?.name
    return name === 'SecurityError'
      ? 'cross-origin'
      : name === 'NotSupportedError'
        ? 'protected'
        : 'unsupported'
  }
}

/** The file `video` is, if the player does well to load it once more rather than have its pictures sent. */
function fileOf(video: HTMLVideoElement): { url: string, duration: number } | null {
  const { currentSrc: url, duration, videoWidth, videoHeight } = video
  const pixels = videoWidth * videoHeight
  // Hidden for a while and sought, a video has no size until its picture is read.
  const large = pixels >= LARGE_PIXELS || (!pixels && video.readyState > 0)
  // The player isn't in the private window: what it loads would be kept.
  return large && /^https?:/.test(url) && Number.isFinite(duration) && !browser.extension?.inIncognitoContext
    ? { url, duration }
    : null
}

const NOT_SHOWN: Size = { width: 0, height: 0 }

/**
 * Videos whose pictures were read. Firefox goes on decoding these in hidden tabs, for as long as the element exists:
 * played by the player as well, a video is decoded twice, which two of 4K 60 fps were too much for.
 */
const read = new WeakSet<HTMLVideoElement>()

/**
 * A relay that got this many frames and this long after the first without one acknowledged is given up for the port
 * (a paused video sends a frame a second).
 */
const RELAY_GIVE_UP_FRAMES = 3
const RELAY_GIVE_UP_MS = 2000

/**
 * Streams the picture of a bound video to the Unison Player, along with its size and subtitles: as frames (`RawSender`)
 * where it can, over a local WebRTC connection otherwise. The page keeps playing the sound. Lives as long as the
 * player's port.
 *
 * In Chrome, frames in blocks took less CPU than hardware H.265 (8 % against 9 to 12 % of a 12-thread CPU for a 1440p
 * and a 784p picture, a quarter of software VP9's), show at the exact size of the tile, skip WebRTC's jitter buffer, and
 * create no hardware encoders, which have killed pages' hardware decoders.
 */
export class MirrorSource {
  /** The WebRTC connection, once the picture goes that way. */
  private rtc: { pc: RTCPeerConnection, sender: RTCRtpSender } | null = null
  /** The sender of the frames, when they go over the port. */
  private raw: RawSender | null = null
  /** Where the frames go, if not over the port: null until the first, `false` once it failed. */
  private relay: FrameRelay | null | false = null
  /** Frames the relay got, and when the first (and its timestamp). */
  private relaySent = 0
  private relaySince = 0
  private relayFirst = Number.POSITIVE_INFINITY
  /** The player acknowledged a frame that went through the relay. */
  private relayAcked = false
  private readonly abort = new AbortController()
  private readonly timer: ReturnType<typeof setInterval>
  private stream: MediaStream | null = null
  /** Frames read from the element one by one, when the browser can. */
  private polled: { track: MediaStreamTrack, stop: () => void } | null = null
  private firefox = false
  /** Extension ports carry frames (Firefox clones messages; Chrome's carry JSON only). */
  private readonly portTakesFrames = !pollsFrames()
  private attached = false
  private subtitles: SubtitleReader | null = null
  /** Players draw their subtitles in animation frames, which hidden tabs don't get otherwise. */
  private readonly animating = keepAnimating()
  /** Signaling is handled in order: a candidate must not overtake the description it belongs to. */
  private queue: Promise<unknown> = Promise.resolve()
  /** Device pixels the player shows the picture at; null until it tells. */
  private view: Size | null = null
  private negotiated = false
  /** The encoding last given to the sender, and the size of the picture it was for. */
  private encoding: { source: Size, encoding: Encoding } | null = null
  private frames = -1
  private stalls = 0
  private frozen = false
  private closed = false
  /** Set while the player shows a copy of the video (`offerCopy`): no picture is read. */
  private copying: AbortController | null = null
  /** Loading a cross-origin video with CORS was tried (`readCrossOrigin`): once is enough. */
  private triedCors = false
  private readonly video: HTMLVideoElement

  constructor(
    private readonly port: Browser.runtime.Port,
    private readonly controller: VideoController,
    /** The token the player takes frames under through a relay (`FrameRelay`), if any. */
    private readonly framesToken?: string,
    /** The formats the player shows frames in, the one preferred first. */
    private readonly formats?: RawFormat[],
    /** The player shows frames that stay on the GPU (`BitmapFrame`). */
    private readonly bitmaps = false,
    /** The token under which the player takes what it needs to show a copy of the video, if it does. */
    copyToken?: string,
  ) {
    this.video = controller.video
    port.onMessage.addListener(message => this.enqueue(() => this.onMessage(message as MirrorRequest)))
    port.onDisconnect.addListener(() => this.close())
    this.timer = setInterval(() => this.checkFrozen(), FROZEN_CHECK_MS)
    this.enqueue(async () => {
      if (copyToken)
        await this.offerCopy(copyToken)
      if (this.sendsFrames())
        this.startRaw()
      else
        await this.startRtc()
    })
  }

  /**
   * Whether to send the picture as frames rather than over WebRTC: where the page can read its video into WebGL 2, and
   * frames reach the player. Where ports carry JSON only (Chrome), that takes a relay (`FrameRelay`: a token
   * and a secure context) and blocks (`rgtc`) the player's GPU decodes.
   */
  private sendsFrames(): boolean {
    if (!RawSender.supported())
      return false
    if (this.portTakesFrames)
      return true
    return !!this.framesToken && isSecureContext && !!this.formats?.includes('rgtc')
  }

  /**
   * Lets the player show a copy of the video rather than its pictures, where the page feeds it through Media Source
   * Extensions, or it is a file of many pixels.
   */
  private async offerCopy(token: string): Promise<void> {
    const video = this.video
    if (this.closed || read.has(video) || video.mediaKeys)
      return
    const copying = new AbortController()
    this.abort.signal.addEventListener('abort', () => copying.abort())
    const { signal } = copying
    const file = fileOf(video)
    if (file) {
      this.post({ type: 'copy', file })
      // The page loads another.
      video.addEventListener('loadedmetadata', () => {
        const file = fileOf(video)
        if (file)
          this.post({ type: 'copy', file })
        else
          this.stopCopying()
      }, { signal })
    }
    else {
      const port = isSecureContext && video.currentSrc.startsWith('blob:')
        ? await tapVideo(video, signal)
        : null
      if (!port || signal.aborted)
        return
      this.post({ type: 'copy' })
      signal.addEventListener('abort', handToPlayer(token, port))
    }
    this.copying = copying
    signal.addEventListener('abort', tellClock(video, clock => this.post({ type: 'clock', clock })))
  }

  /** The player can't show a copy (any more). */
  private stopCopying(): void {
    this.copying?.abort()
    this.copying = null
    this.showView()
  }

  /** Has the pictures sent at the size the player shows them at. */
  private showView(): void {
    if (this.raw && !this.copying)
      read.add(this.video)
    this.raw?.setView(this.copying
      ? NOT_SHOWN
      : this.view)
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    clearInterval(this.timer)
    this.abort.abort()
    this.subtitles?.dispose()
    this.animating()
    this.polled?.stop()
    this.raw?.close()
    if (this.relay)
      this.relay.dispose()
    this.rtc?.pc.close()
    // Firefox captures are reused: stopping them would silence the page.
    if (this.stream && !this.firefox) {
      for (const track of this.stream.getTracks())
        track.stop()
    }
    try {
      this.port.disconnect()
    }
    catch {
      // Already disconnected.
    }
  }

  private startRaw(): void {
    if (this.closed)
      return
    if (this.video.mediaKeys) {
      this.attach()
      this.post({ type: 'issue', issue: 'protected' })
      return
    }
    this.post({ type: 'issue', issue: null })
    const format = this.formats?.[0] === 'rgtc'
      ? 'rgtc'
      : 'i420'
    this.raw = new RawSender(this.video, format, frame => this.sendFrame(frame), (issue) => {
      if (issue === 'cross-origin-retry') {
        if (this.triedCors) {
          this.post({ type: 'issue', issue: 'cross-origin' })
          return
        }
        this.triedCors = true
        readCrossOrigin(this.controller).then((readable) => {
          if (this.closed)
            return
          if (readable) {
            this.post({ type: 'issue', issue: null })
            this.raw?.retry()
          }
          else {
            this.post({ type: 'issue', issue: 'cross-origin' })
          }
        }, () => this.post({ type: 'issue', issue: 'cross-origin' }))
        return
      }
      this.post({ type: 'issue', issue })
    })
    this.showView()
    this.attach()
  }

  /**
   * Passes a frame on to the player: through a relay frame in the page where the player gave a token for it, over the
   * port where it didn't, while the relay loads, or if it doesn't get frames through (a page can keep it from loading).
   * Where the port can't carry frames (Chrome), they wait for the relay, and the picture goes over WebRTC without it.
   */
  private sendFrame(frame: RawFrame | BitmapFrame): void {
    // A relay in a page that isn't a secure context isn't one either, and can't reach the player's hub.
    if (this.relay === null && this.framesToken && isSecureContext) {
      this.relay = new FrameRelay(
        this.framesToken,
        !this.portTakesFrames,
        () => this.raw?.opened(this.bitmaps),
        timestamp => this.raw?.next(timestamp),
      )
      this.post({ type: 'relay' })
    }
    if (this.relay) {
      const failed = !this.relayAcked && this.relaySent >= RELAY_GIVE_UP_FRAMES
        && performance.now() - this.relaySince >= RELAY_GIVE_UP_MS
      const result = failed
        ? 'gone'
        : this.relay.send(frame)
      if (result === 'sent') {
        if (this.relaySent++ === 0) {
          this.relaySince = performance.now()
          this.relayFirst = frame.timestamp
        }
        return
      }
      // Until the relay has loaded, the few frames go over the port.
      if (result === 'gone') {
        this.relay.dispose()
        this.relay = false
      }
    }
    if (this.portTakesFrames && 'data' in frame)
      this.post({ type: 'frame', ...frame })
    else if (this.relay !== null && !this.relay)
      this.fallBackToRtc()
  }

  /** The frames don't get through (Chrome): send the picture over WebRTC after all. */
  private fallBackToRtc(): void {
    this.raw?.close()
    this.raw = null
    this.enqueue(() => this.startRtc())
  }

  private async startRtc(): Promise<void> {
    if (this.closed)
      return
    const pc = new RTCPeerConnection()
    const transceiver = pc.addTransceiver('video', { direction: 'sendonly' })
    this.rtc = { pc, sender: transceiver.sender }
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) {
        this.post({
          type: 'ice',
          candidate: e.candidate.toJSON(),
        })
      }
    })
    this.attach()
    this.read()
    const size = this.size()
    await preferHardware(transceiver, size.width > 0
      ? size
      : { width: 1920, height: 1080 })
    await pc.setLocalDescription()
    this.post({ type: 'offer', sdp: pc.localDescription!.sdp })
  }

  private attach(): void {
    if (this.attached)
      return
    this.attached = true
    const signal = this.abort.signal
    const size = () => {
      if (this.video.videoWidth > 0) {
        this.post({
          type: 'size',
          ...this.size(),
        })
        this.configure()
      }
    }
    this.video.addEventListener('resize', size, { signal })
    this.video.addEventListener('loadedmetadata', size, { signal })
    size()
    this.subtitles = new SubtitleReader(this.video, text => this.post({ type: 'subtitles', text }))
  }

  /** Each frame once, where the browser can; the element's own capture otherwise, or once reading frames fails. */
  private read(): void {
    this.polled = pollFrames(this.video, () => {
      this.polled = null
      if (!this.closed)
        this.capture()
    })
    if (this.polled) {
      this.post({ type: 'issue', issue: null })
      this.rtc?.sender.replaceTrack(this.polled.track).catch(() => {})
    }
    else {
      this.capture()
    }
  }

  /** Send the element's own capture, or tell why it can't be captured. */
  private capture(): void {
    const captured = capture(this.video)
    if (captured === 'cross-origin' && !this.triedCors) {
      this.triedCors = true
      this.readCrossOrigin()
      return
    }
    this.post({
      type: 'issue',
      issue: typeof captured === 'string'
        ? captured
        : null,
    })
    if (typeof captured === 'string')
      return
    const { stream, firefox } = captured
    this.stream = stream
    this.firefox = firefox
    // Tracks are replaced when the element loads another source or plays again after ending.
    const sync = () => {
      if (!firefox) {
        for (const track of stream.getAudioTracks())
          track.stop()
      }
      const sender = this.rtc?.sender
      const track = stream.getVideoTracks().find(t => t.readyState === 'live') ?? null
      if (sender && track && track !== sender.track)
        sender.replaceTrack(track).catch(() => {})
    }
    const signal = this.abort.signal
    stream.addEventListener('addtrack', sync, { signal })
    stream.addEventListener('removetrack', sync, { signal })
    sync()
  }

  /** A cross-origin video, which its server may let the page read once loaded with CORS: read again then. */
  private readCrossOrigin(): void {
    readCrossOrigin(this.controller).then((readable) => {
      if (this.closed)
        return
      if (readable)
        this.read()
      else this.post({ type: 'issue', issue: 'cross-origin' })
    }, () => this.post({ type: 'issue', issue: 'cross-origin' }))
  }

  private size(): Size {
    return { width: this.video.videoWidth, height: this.video.videoHeight }
  }

  /** Encode the picture at the size the player shows it, with a bitrate to match. */
  private configure(): void {
    this.enqueue(async () => {
      const sender = this.rtc?.sender
      if (this.closed || !this.negotiated || !sender)
        return
      const source = this.size()
      const last = this.encoding
      const current = last && last.source.width === source.width && last.source.height === source.height
        ? last.encoding
        : null
      const target = encodingFor(source, this.view, current)
      if (current && JSON.stringify(target) === JSON.stringify(current))
        return
      // Parameters are only valid until the next task, so each attempt reads them again.
      const apply = (preference?: string) => {
        const params = sender.getParameters()
        if (!params.encodings?.length)
          return Promise.resolve()
        params.encodings = params.encodings.map(e => ({
          ...e,
          ...target,
        }))
        if (preference)
          Object.assign(params, { degradationPreference: preference })
        return sender.setParameters(params)
      }
      // Older browsers don't know the preference and reject it.
      await apply(KEEP_PICTURE).catch(() => apply()).catch(() => {})
      this.encoding = { source, encoding: target }
    })
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch(() => {})
  }

  private async onMessage(message: MirrorRequest): Promise<void> {
    if (this.closed)
      return
    const pc = this.rtc?.pc
    switch (message.type) {
      case 'answer':
        if (!pc)
          return
        await pc.setRemoteDescription({
          type: 'answer',
          sdp: highBitrate(message.sdp),
        })
        this.negotiated = true
        this.configure()
        break
      case 'view':
        this.view = { width: message.width, height: message.height }
        this.showView()
        this.configure()
        break
      case 'pictures':
        this.stopCopying()
        break
      case 'ice':
        await pc?.addIceCandidate(message.candidate).catch(() => {})
        break
      case 'ack':
        if (message.timestamp >= this.relayFirst)
          this.relayAcked = true
        this.raw?.ack(message.timestamp, message.hold)
        break
    }
  }

  /**
   * Chrome stops decoding videos that stayed in a background tab for a while; capturing them then shows a still.
   * Firefox doesn't once the picture is read, and doesn't count the frames of a captured element.
   */
  private checkFrozen(): void {
    if ((this.raw && this.portTakesFrames) || this.firefox)
      return
    const v = this.video
    const frames = v.getVideoPlaybackQuality?.().totalVideoFrames ?? -1
    const stalled = frames >= 0
      && frames === this.frames
      && document.visibilityState === 'hidden'
      && !v.paused
      && !v.seeking
      && v.readyState >= 3
    this.frames = frames
    this.stalls = stalled
      ? this.stalls + 1
      : 0
    const frozen = this.stalls >= 2
    if (frozen !== this.frozen) {
      this.frozen = frozen
      this.post({ type: 'frozen', frozen })
    }
  }

  private post(message: MirrorEvent): void {
    if (this.closed)
      return
    try {
      this.port.postMessage(message)
    }
    catch {
      this.close()
    }
  }
}
