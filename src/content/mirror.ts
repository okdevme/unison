import type { Browser } from 'wxt/browser'
import type { VideoController } from './controller'
import type { Encoding, Size } from '@/core/encoding'
import type { MirrorEvent, MirrorIssue, MirrorRequest } from '@/core/protocol'
import { encodingFor, rankCodecs } from '@/core/encoding'
import { highBitrate } from '@/core/sdp'
import { keepAnimating } from './animation'
import { readCrossOrigin } from './cors'
import { pollFrames } from './frames'
import { SubtitleReader } from './subtitles'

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

/**
 * Streams the picture of a bound video to the Unison Player over a local WebRTC connection, along with its size and
 * subtitles. The page keeps playing the sound. Lives as long as the player's port.
 */
export class MirrorSource {
  private readonly pc = new RTCPeerConnection()
  private readonly sender: RTCRtpSender
  private readonly abort = new AbortController()
  private readonly timer: ReturnType<typeof setInterval>
  private stream: MediaStream | null = null
  /** Frames read from the element one by one, when the browser can. */
  private polled: { track: MediaStreamTrack, stop: () => void } | null = null
  private firefox = false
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
  /** Loading a cross-origin video with CORS was tried (`readCrossOrigin`): once is enough. */
  private triedCors = false
  private readonly video: HTMLVideoElement

  constructor(
    private readonly port: Browser.runtime.Port,
    private readonly controller: VideoController,
  ) {
    this.video = controller.video
    const transceiver = this.pc.addTransceiver('video', { direction: 'sendonly' })
    this.sender = transceiver.sender
    this.pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) {
        this.post({
          type: 'ice',
          candidate: e.candidate.toJSON(),
        })
      }
    })
    port.onMessage.addListener(message => this.enqueue(() => this.onMessage(message as MirrorRequest)))
    port.onDisconnect.addListener(() => this.close())
    this.timer = setInterval(() => this.checkFrozen(), FROZEN_CHECK_MS)
    this.attach()
    this.enqueue(async () => {
      const size = this.size()
      await preferHardware(transceiver, size.width > 0
        ? size
        : { width: 1920, height: 1080 })
      await this.pc.setLocalDescription()
      this.post({ type: 'offer', sdp: this.pc.localDescription!.sdp })
    })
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
    this.pc.close()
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

  private attach(): void {
    this.read()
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
      this.sender.replaceTrack(this.polled.track).catch(() => {})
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
      const track = stream.getVideoTracks().find(t => t.readyState === 'live') ?? null
      if (track && track !== this.sender.track)
        this.sender.replaceTrack(track).catch(() => {})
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
      if (this.closed || !this.negotiated)
        return
      const source = this.size()
      const last = this.encoding
      const current = last && last.source.width === source.width && last.source.height === source.height
        ? last.encoding
        : null
      const target = encodingFor(source, this.view, current)
      if (current && JSON.stringify(target) === JSON.stringify(current))
        return
      const sender = this.sender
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
    if (message.type === 'answer') {
      await this.pc.setRemoteDescription({
        type: 'answer',
        sdp: highBitrate(message.sdp),
      })
      this.negotiated = true
      this.configure()
    }
    else if (message.type === 'view') {
      this.view = { width: message.width, height: message.height }
      this.configure()
    }
    else if (message.type === 'ice') {
      await this.pc.addIceCandidate(message.candidate).catch(() => {})
    }
  }

  /** Chrome stops decoding videos that stayed in a background tab for a while; capturing them then shows a still. */
  private checkFrozen(): void {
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
