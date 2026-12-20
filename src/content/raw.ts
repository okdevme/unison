import type { RawFrame } from './relay'
import type { RawFormat, Size } from '@/core/encoding'
import type { MirrorIssue } from '@/core/protocol'
import { FrameRate, rawMaxPixels, rawSizeFor } from '@/core/encoding'
import { FrameStamps } from '@/core/stamps'
import { pollsFrames } from './frames'
import { FrameGrabber } from './grabber'
import { ticks } from './ticks'

/** How often the video is looked at for a new frame: well within a frame of 60 fps. */
const POLL_MS = 4
/** A paused video is sent again now and then, in case a change of its picture went unnoticed. */
const REPEAT_MS = 1000
/** Grabs read back from the GPU at once. */
const MAX_GRABS = 2
/** Frames sent that the player hasn't shown yet: no more are taken until it has. */
const MAX_IN_FLIGHT = 3
/** Frames not acknowledged after this long are taken for lost (the player missed them), so sending doesn't stop. */
const ACK_TIMEOUT_MS = 1000
/** The element's frame counter standing still this long while its time moves means it doesn't count (captured). */
const STUCK_COUNTER_MS = 300
/** A video with data but no size is drawn this often, until it has one. */
const WAKE_MS = 1000
const HAVE_CURRENT_DATA = 2

/**
 * Sends the picture of a video to the Unison Player in Chrome and Firefox, each frame
 * once as the element shows it, without a video encoder: scaled to the size shown and packed on the GPU (`FrameGrabber`)
 * into `format` (BC4/BC5 blocks the player's GPU decodes, or I420), read back and passed on (`send`: through a
 * `FrameRelay`, or over the mirror port). Release Firefox gives extensions no hardware encoder (WebCodecs encodes in the
 * tab's process, in software only): VP8 took 55 % of a 12-thread CPU for two videos in full screen and fell behind,
 * software H.264 nearly as much. Frames in blocks took 5 % on top of playback (I420: 10 %). The player paces them by
 * when they were shown.
 */
export class RawSender {
  /** Whether this browser can read pictures this way. */
  static supported(): boolean {
    if (typeof OffscreenCanvas === 'undefined')
      return false
    try {
      new FrameGrabber().dispose()
      return true
    }
    catch {
      return false
    }
  }

  private grabber: FrameGrabber | null = null
  private view: Size | null = null
  /** The size frames are taken at, and the size of the source it is for. */
  private size: Size | null = null
  private source: Size | null = null
  private readonly rate = new FrameRate()
  /** Frames sent and not acknowledged yet: timestamp, and when sent. */
  private readonly inFlight: { timestamp: number, at: number }[] = []
  /** Grab at the next look, whatever the counters say. */
  private forced = true
  /** The element's frame counter and time when the last frame was taken. */
  private frames = -1
  private time = Number.NaN
  /** The counter as last seen, and since when. */
  private counted = -1
  private countedAt = 0
  private grabbedAt = Number.NEGATIVE_INFINITY
  private wokenAt = Number.NEGATIVE_INFINITY
  private lastStamp = 0
  private readonly stamps = pollsFrames()
    ? new FrameStamps('raw')
    : null

  private mediaTime = Number.NaN
  /** Set while the picture can't be read: nothing is tried until `retry`. */
  private blocked = false
  private readonly abort = new AbortController()
  private readonly stopTicks: () => void
  private closed = false

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly format: RawFormat,
    /** Copies the frame on: its buffer is used again right after. */
    private readonly send: (frame: RawFrame) => void,
    /** The picture can't be read (null: it can again). */
    private readonly onIssue: (issue: MirrorIssue | 'cross-origin-retry' | null) => void,
  ) {
    const signal = this.abort.signal
    const force = () => {
      this.forced = true
    }
    for (const type of [
      'seeked',
      'loadeddata',
      'resize',
      'playing',
      'pause',
    ])
      video.addEventListener(type, force, { signal })
    // Not the page's own timer: a hidden tab runs it once a second.
    this.stopTicks = ticks(POLL_MS, () => this.tick())
  }

  /** Device pixels the player shows the picture at; null until it tells, 0 × 0 while it doesn't. */
  setView(view: Size | null): void {
    this.view = view
    this.forced = true
  }

  /** The player took in the frames up to `timestamp`. */
  ack(timestamp: number): void {
    while (this.inFlight.length && this.inFlight[0]!.timestamp <= timestamp)
      this.inFlight.shift()
  }

  /** Read the picture again, after the element was made readable (CORS). */
  retry(): void {
    this.blocked = false
    this.forced = true
    this.grabber?.dispose()
    this.grabber = null
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    this.abort.abort()
    this.stopTicks()
    this.grabber?.dispose()
    this.grabber = null
  }

  private tick(): void {
    if (this.closed)
      return
    const grabber = this.grabber
    if (grabber?.busy)
      grabber.poll()
    const now = performance.now()
    while (this.inFlight.length && now - this.inFlight[0]!.at > ACK_TIMEOUT_MS)
      this.inFlight.shift()
    if (this.blocked)
      return
    const video = this.video
    const view = this.view
    if (view && (view.width <= 0 || view.height <= 0))
      return
    if (video.readyState < HAVE_CURRENT_DATA)
      return
    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      this.wake(now)
      return
    }
    if ((grabber?.busy ?? 0) >= MAX_GRABS || this.inFlight.length >= MAX_IN_FLIGHT)
      return
    const frame = this.stamps && !video.paused && !video.mediaKeys && !video.srcObject
      ? this.currentFrame()
      : null
    if (!frame || !this.stamps) {
      if (this.due(now))
        this.grab(now)
      return
    }
    // The element can advance between checking the timestamp and uploading the texture.
    // Upload the exact picture we stamped, including when two ticks straddle a refresh.
    try {
      const media = frame.timestamp
      const stamp = this.stamps.stamp(media, video.playbackRate, now * 1000)
      if (stamp === null && !this.forced)
        return
      if (media > this.mediaTime && video.playbackRate > 0)
        this.rate.frames(1, (media - this.mediaTime) / (1000 * video.playbackRate))
      this.mediaTime = media
      this.grab(now, stamp ?? now * 1000, frame)
    }
    finally {
      frame.close()
    }
  }

  /**
   * Firefox suspends the decoding of a video hidden for 10 s. Sought after that, it plays on with a size of 0 × 0 until
   * something draws it: its size then comes back with a `resize`, a few ms later.
   */
  private wake(now: number): void {
    if (now - this.wokenAt < WAKE_MS)
      return
    this.wokenAt = now
    try {
      new OffscreenCanvas(2, 2).getContext('2d')?.drawImage(this.video, 0, 0, 2, 2)
    }
    catch {
      // Nothing to draw yet: tried again later.
    }
  }

  /**
   * Chrome updates a hidden, silent video's frame counter in bursts up to 250 ms apart.
   * Reading the picture keeps it decoding and gives its actual media time. Firefox reads
   * the pixels back for VideoFrame(video), so keep using its counter.
   */
  private currentFrame(): VideoFrame | null {
    try {
      return new VideoFrame(this.video)
    }
    catch {
      // Let the grabber report unreadable frames and handle CORS as usual.
      return null
    }
  }

  /** Whether the element shows a frame that wasn't sent yet. */
  private due(now: number): boolean {
    const video = this.video
    const frames = video.getVideoPlaybackQuality().totalVideoFrames
    if (frames !== this.counted) {
      if (this.counted >= 0 && !video.paused)
        this.rate.frames(frames - this.counted, now - this.countedAt)
      this.counted = frames
      this.countedAt = now
    }
    if (this.forced || frames !== this.frames)
      return true
    // Seeked while paused, or the counter doesn't count (Firefox stops counting frames of a captured element): the
    // time is all there is to go by.
    if (video.currentTime !== this.time && (video.paused || now - this.countedAt > STUCK_COUNTER_MS))
      return true
    return video.paused && now - this.grabbedAt >= REPEAT_MS
  }

  private grab(now: number, stamp = now * 1000, frame?: VideoFrame): void {
    const video = this.video
    const source = { width: video.videoWidth, height: video.videoHeight }
    const sameSource = this.source?.width === source.width && this.source?.height === source.height
    const size = rawSizeFor(source, this.view, sameSource ? this.size : null, rawMaxPixels(this.rate.fps, this.format))
    if (!size)
      return
    this.size = size
    this.source = source
    let grabber = this.grabber
    if (grabber?.contextLost) {
      grabber.dispose()
      grabber = this.grabber = null
    }
    let pending: ReturnType<FrameGrabber['grab']>
    try {
      grabber ??= this.grabber = new FrameGrabber()
      pending = grabber.grab(frame ?? video, size, this.format)
    }
    catch (error) {
      this.grabber?.dispose()
      this.grabber = null
      this.blocked = true
      this.onIssue((error as { name?: string } | null)?.name === 'SecurityError'
        ? 'cross-origin-retry'
        : 'unsupported')
      return
    }
    this.forced = false
    this.grabbedAt = now
    this.frames = this.counted
    this.time = video.currentTime
    // Acknowledgements need strictly increasing timestamps, even across pauses and seeks.
    const timestamp = Math.max(Math.round(stamp), this.lastStamp + 1)
    this.lastStamp = timestamp
    this.inFlight.push({ timestamp, at: now })
    void pending.then((grab) => {
      if (!grab || this.closed) {
        grab?.release()
        return
      }
      this.send({
        timestamp,
        ...grab.size,
        format: grab.format,
        data: grab.data.buffer as ArrayBuffer,
      })
      grab.release()
    })
  }
}
