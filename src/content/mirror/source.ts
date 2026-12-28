import type { Browser } from 'wxt/browser'
import type { VideoController } from '@/content/video/controller'
import type { RawFormat, Size } from '@/core/pictures/encoding'
import type { BitmapFrame, RawFrame } from '@/core/pictures/frames'
import type { MirrorEvent, MirrorRequest } from '@/core/protocol'
import { keepAnimating } from '@/content/page-world/animation'
import { SubtitleReader } from '@/content/page/subtitles'
import { readCrossOrigin } from '@/content/video/cors'
import { offerCopy } from './copy-offer'
import { FrameRelay } from './frame-relay'
import { pollsFrames } from './poll-frames'
import { RawSender } from './raw-sender'
import { RtcSender } from './rtc-sender'

const FROZEN_CHECK_MS = 1000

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
  /** Sends the picture over WebRTC, once it goes that way. */
  private rtc: RtcSender | null = null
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

  private frames = -1
  private stalls = 0
  private frozen = false
  private closed = false
  /** Set while the player shows a copy of the video (`offerCopy`): no picture is read. */
  private copying: AbortController | null = null
  /** Loading a cross-origin video with CORS was tried (`retryCrossOrigin`): once is enough. */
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
      if (copyToken && !read.has(this.video) && !this.video.mediaKeys) {
        this.copying = await offerCopy(
          this.video,
          copyToken,
          this.abort.signal,
          message => this.post(message),
          () => this.stopCopying(),
        )
      }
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
    this.raw?.close()
    if (this.relay)
      this.relay.dispose()
    this.rtc?.close()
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
        this.retryCrossOrigin(() => {
          this.post({ type: 'issue', issue: null })
          this.raw?.retry()
        })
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
    this.rtc = new RtcSender(this.video, {
      post: message => this.post(message),
      retryCrossOrigin: retry => this.retryCrossOrigin(retry),
    })
    this.attach()
    await this.rtc.start()
  }

  /** A cross-origin video, which its server may let the page read once loaded with CORS: `retry` then. */
  private retryCrossOrigin(retry: () => void): void {
    const failed = () => this.post({ type: 'issue', issue: 'cross-origin' })
    if (this.triedCors)
      return failed()
    this.triedCors = true
    readCrossOrigin(this.controller).then((readable) => {
      if (this.closed)
        return
      if (readable)
        retry()
      else failed()
    }, failed)
  }

  /** Encode the picture at the size the player shows it, once the messages before are handled. */
  private configure(): void {
    this.enqueue(async () => this.rtc?.configure(this.view))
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
          width: this.video.videoWidth,
          height: this.video.videoHeight,
        })
        this.configure()
      }
    }
    this.video.addEventListener('resize', size, { signal })
    this.video.addEventListener('loadedmetadata', size, { signal })
    size()
    this.subtitles = new SubtitleReader(this.video, text => this.post({ type: 'subtitles', text }))
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch(() => {})
  }

  private async onMessage(message: MirrorRequest): Promise<void> {
    if (this.closed)
      return
    switch (message.type) {
      case 'answer':
        await this.rtc?.answer(message.sdp)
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
        await this.rtc?.addCandidate(message.candidate)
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
    if ((this.raw && this.portTakesFrames) || this.rtc?.capturedByFirefox)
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
