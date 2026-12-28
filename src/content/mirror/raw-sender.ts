import type { Ticks } from '@/content/ticks'
import type { RawFormat, Size } from '@/core/pictures/encoding'
import type { BitmapFrame, RawFrame } from '@/core/pictures/frames'
import type { MirrorIssue } from '@/core/protocol'
import { ticks } from '@/content/ticks'
import { FrameRate, rawMaxPixels, rawSizeFor } from '@/core/pictures/encoding'
import { CountedStamps, FrameStamps } from '@/core/timing/stamps'
import { WallClock } from '@/core/timing/wall-clock'
import { FrameGrabber } from './grabber'
import { pollsFrames } from './poll-frames'

/** How often the video is looked at for a new frame: well within a frame of 60 fps. */
const POLL_MS = 4
/**
 * How often one of up to `SLOW_FPS` is: looking as often as for faster ones cost a tenth of all of Chrome's CPU, and
 * the player holds frames back longer than they are picked up late.
 */
const SLOW_POLL_MS = 8
const SLOW_FPS = 30
/** Chrome moves a hidden video on by itself for a second after each time it is asked to (`RawSender.keepMoving`). */
const KEEP_MOVING_MS = 500
/** A paused video is sent again now and then, in case a change of its picture went unnoticed. */
const REPEAT_MS = 1000
/** Grabs read back from the GPU at once. */
const MAX_GRABS = 2
/**
 * Frames sent that the player hasn't acknowledged yet, at most: as many as the video shows in this time (ms), and not
 * fewer than this. The player tells every 45 ms, and that takes 12 to 22 ms in Firefox, but up to 73 ms now and then, for
 * all tabs at once: with 3 frames at 60 fps, both videos missed a picture then.
 */
const IN_FLIGHT_MS = 150
const MIN_IN_FLIGHT = 3
/**
 * Pictures waiting for others to be read back or acknowledged, at most: the video needs their textures for its next ones.
 */
const MAX_HELD = 3
/** Frames not acknowledged after this long are taken for lost (the player missed them), so sending doesn't stop. */
const ACK_TIMEOUT_MS = 1000
/** The element's frame counter standing still this long while its time moves means it doesn't count (captured). */
const STUCK_COUNTER_MS = 300
/** A video with data but no size is drawn this often, until it has one. */
const WAKE_MS = 1000
/**
 * How long the clock rests while no frame can be due: the video is paused, or the player doesn't show it. Events wake
 * it. It doesn't rest between the frames of a playing video: Chrome skipped some of a hidden video's pictures then, and
 * it saved nothing.
 */
const IDLE_REST_MS = 200
/**
 * While the player calls for its pictures (`RawSender.next`; the last time this long ago at most), those it doesn't call
 * for are sent this much later than it asked: the call may be on its way. In ms.
 */
const CALLING_MS = 100
const CALL_GRACE_MS = 2
/**
 * The video's latest pictures, this many of them, are kept from its decoder until the player drew another one, and a few
 * more where its calls don't come (`RawSender.keep`).
 */
const KEPT = 4
const KEPT_SPARE = 2
/**
 * Fewer are kept once the video still shows a picture that many ms, and of its pictures, after its time, at so many looks in
 * a row: after a pause of the page, the first look sees an old picture, too.
 */
const BEHIND_MS = 10
const BEHIND_FRAMES = 2.5
const BEHIND_LOOKS = 3
/** Bitmaps lost in a row (`ACK_TIMEOUT_MS`) before frames are packed instead. */
const MAX_LOST_BITMAPS = 3
const HAVE_CURRENT_DATA = 2

/**
 * Sends the picture of a video to the Unison Player in Chrome and Firefox, each frame
 * once as the element shows it, without a video encoder: scaled to the size shown and packed on the GPU (`FrameGrabber`)
 * into `format` (BC4/BC5 blocks the player's GPU decodes, or I420), read back and passed on (`send`: through a
 * `FrameRelay`, or over the mirror port). Release Firefox gives extensions no hardware encoder (WebCodecs encodes in the
 * tab's process, in software only): VP8 took 55 % of a 12-thread CPU for two videos in full screen and fell behind,
 * software H.264 nearly as much. Frames in blocks took 5 % on top of playback (I420: 10 %). The player paces them by
 * when they were shown.
 *
 * In Chrome they needn't be read back at all (`opened`): a bitmap that stays on the GPU goes to the player as a
 * handle of its texture, which takes a third to two fifths off the CPU of all of Chrome.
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
  private readonly wall = new WallClock()
  private readonly stamps = pollsFrames()
    ? new FrameStamps('raw')
    : null

  private readonly counts = this.stamps
    ? null
    : new CountedStamps()

  private mediaTime = Number.NaN
  /**
   * Pictures waiting to be sent, `hold` ms after their stamps (µs), and once there is room for them; `late`: how long
   * after it a picture typically comes up (ms).
   */
  private readonly held: { frame: VideoFrame, stamp: number, late: number }[] = []
  private hold: number | null = null
  /** The video's latest pictures, and how many of them are kept at most (`keep`). */
  private readonly kept: VideoFrame[] = []
  private keeps = KEPT
  /** Looks in a row at which the video was behind. */
  private behind = 0
  /** When the player last called for a picture. */
  private calledAt = Number.NEGATIVE_INFINITY
  /** Set while the picture can't be read: nothing is tried until `retry`. */
  private blocked = false
  private readonly abort = new AbortController()
  private readonly clock: Ticks
  private resting = false
  /** The period the clock ticks at. */
  private every = POLL_MS
  /** Frames are sent as bitmaps that stay on the GPU. */
  private bitmaps = false
  /** Bitmaps in a row the player didn't acknowledge. */
  private lostBitmaps = 0
  /** The latest request of `keepMoving`. */
  private asked: { id: number, at: number } | null = null
  private closed = false

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly format: RawFormat,
    /** Passes the frame on, moving its bytes or copying them: those left are used again right after. */
    private readonly send: (frame: RawFrame | BitmapFrame) => void,
    /** The picture can't be read (null: it can again). */
    private readonly onIssue: (issue: MirrorIssue | 'cross-origin-retry' | null) => void,
  ) {
    const signal = this.abort.signal
    const force = () => this.force()
    for (const type of [
      'seeked',
      'loadeddata',
      'resize',
      'playing',
      'pause',
    ])
      video.addEventListener(type, force, { signal })
    // Not the page's own timer: a hidden tab runs it once a second.
    this.clock = ticks(POLL_MS, () => this.tick())
  }

  /** Take a frame at the next tick, whatever the counters say, and tick again. */
  private force(): void {
    this.forced = true
    if (this.resting) {
      this.resting = false
      this.clock.set({ every: this.every, rest: 0 })
    }
  }

  /**
   * The player gets the frames from now on, those sent before are lost; `bitmaps`: it shows bitmaps that stay on the
   * GPU (`BitmapFrame`), so frames are no longer read back.
   */
  opened(bitmaps: boolean): void {
    this.bitmaps = bitmaps
    this.inFlight.length = 0
    this.force()
  }

  /** Device pixels the player shows the picture at; null until it tells, 0 × 0 while it doesn't. */
  setView(view: Size | null): void {
    this.view = view
    this.force()
  }

  /**
   * The player took in the frames up to `timestamp`, and wants pictures sent `hold` ms after their stamps (bitmaps
   * only). It has the pictures of all tabs sent at the same moment, away from when it draws: reading a picture made
   * the GPU wait for the video's next one to be decoded (they share a texture on NVIDIA), up to 15 ms where it was read
   * right when it came up, and everything drawn after it waited too.
   */
  ack(timestamp: number, hold: number | null = null): void {
    this.hold = hold
    this.lostBitmaps = 0
    while (this.inFlight.length && this.inFlight[0]!.timestamp <= timestamp)
      this.inFlight.shift()
  }

  /**
   * The player drew a picture. The one after that stamped `after` is read now, if it is waiting (0: the player has it
   * already), and the video's decoder gets a texture back (`keep`).
   */
  next(after: number): void {
    if (this.closed)
      return
    const now = performance.now()
    this.calledAt = now
    if (this.lastStamp <= after)
      this.sendHeld(now, false, 1)
    this.release(this.keeps)
  }

  /**
   * Keeps a picture's texture from the video's decoder until the player drew some more. For each it gets back, it decodes
   * another picture of the video, up to 6 ms for one of 4K, and all the GPU is asked to draw meanwhile waits for it. Started
   * right after a page was drawn, that is over when the next page is.
   *
   * Without that, it had textures to spare with VP9 and AV1, and Chrome had it decode four pictures at once whenever the
   * video had shown four: 15 to 30 ms of work, begun just as the player's page was on its way to the screen. A third of
   * those pages came too late.
   */
  private keep(frame: VideoFrame): void {
    if (!this.keeps)
      return
    this.kept.push(frame.clone())
    this.release(this.keeps + KEPT_SPARE)
  }

  /**
   * A video whose pictures refer to many others may need more of its textures. It stops then, showing the picture at `media`
   * (µs) for too long: it gets them all back, and fewer are kept from then on.
   */
  private checkBehind(media: number): void {
    const { currentTime, playbackRate } = this.video
    const behind = (currentTime * 1000 - media / 1000) / playbackRate
    this.behind = this.kept.length && behind > BEHIND_MS + BEHIND_FRAMES * 1000 / (this.rate.fps ?? 0)
      ? this.behind + 1
      : 0
    if (this.behind < BEHIND_LOOKS)
      return
    this.behind = 0
    this.keeps = Math.max(0, this.keeps - 1)
    this.release()
  }

  /** Leaves the video's decoder all but the latest `count` pictures. */
  private release(count = 0): void {
    while (this.kept.length > count)
      this.kept.shift()!.close()
  }

  /** Read the picture again, after the element was made readable (CORS). */
  retry(): void {
    this.blocked = false
    this.force()
    this.grabber?.dispose()
    this.grabber = null
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    this.abort.abort()
    this.clock.stop()
    if (this.asked)
      this.video.cancelVideoFrameCallback(this.asked.id)
    this.drop()
    this.grabber?.dispose()
    this.grabber = null
  }

  private tick(): void {
    if (this.closed)
      return
    this.look()
    this.resting = this.idle()
    const every = (this.rate.fps ?? Infinity) > SLOW_FPS
      ? POLL_MS
      : SLOW_POLL_MS
    if (this.resting || every !== this.every) {
      this.every = every
      this.clock.set({
        every,
        rest: this.resting
          ? IDLE_REST_MS
          : 0,
      })
    }
  }

  /** Whether nothing is due until an event tells: no frame to take, none being read back. */
  private idle(): boolean {
    if (this.closed || this.grabber?.busy)
      return false
    const view = this.view
    return this.blocked || (view !== null && (view.width <= 0 || view.height <= 0)) || (this.video.paused && !this.forced)
  }

  private look(): void {
    const grabber = this.grabber
    if (grabber?.busy)
      grabber.poll()
    const now = performance.now()
    while (this.inFlight.length && now - this.inFlight[0]!.at > ACK_TIMEOUT_MS) {
      this.inFlight.shift()
      // The player stopped getting them (the GPU process restarted): pack the frames, which always get there.
      if (this.bitmaps && ++this.lostBitmaps >= MAX_LOST_BITMAPS)
        this.bitmaps = false
    }
    if (this.blocked) {
      this.drop()
      return
    }
    const video = this.video
    const view = this.view
    if (view && (view.width <= 0 || view.height <= 0)) {
      this.drop()
      return
    }
    this.sendHeld(now)
    // The player draws no more pictures: the video may need all of its decoder's textures to go on.
    if (video.paused || video.seeking || now - this.calledAt >= CALLING_MS)
      this.release()
    if (video.readyState < HAVE_CURRENT_DATA)
      return
    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      this.wake(now)
      return
    }
    const frame = this.stamps && !video.paused && !video.mediaKeys && !video.srcObject
      ? this.currentFrame()
      : null
    if (!frame || !this.stamps) {
      if (this.room && this.due(now)) {
        this.sendHeld(now, true)
        if (this.room) {
          this.grab(now, this.counts && !video.paused
            ? this.counts.stamp(this.counted, video.playbackRate, now) * 1000
            : undefined)
        }
      }
      return
    }
    if (this.every === POLL_MS)
      this.keepMoving(now)
    // The element can advance between checking the timestamp and uploading the texture.
    // Upload the exact picture we stamped, including when two ticks straddle a refresh.
    try {
      const media = frame.timestamp
      this.checkBehind(media)
      const stamp = this.stamps.stamp(media, video.playbackRate, now * 1000)
      if (stamp === null && !this.forced)
        return
      if (media > this.mediaTime && video.playbackRate > 0)
        this.rate.frames(1, (media - this.mediaTime) / (1000 * video.playbackRate))
      this.mediaTime = media
      if (stamp !== null && now - this.calledAt < CALLING_MS)
        this.keep(frame)
      const hold = this.bitmaps && this.hold !== null && stamp !== null && !this.forced
      const late = this.stamps.lateness / 1000
      if (!hold)
        this.sendHeld(now, true)
      if (!hold && this.room) {
        this.grab(now, stamp ?? now * 1000, frame, stamp === null
          ? 0
          : late)
      }
      else if (stamp !== null) {
        this.held.push({
          frame: frame.clone(),
          stamp,
          late,
        })
        if (this.held.length > MAX_HELD) {
          this.sendHeld(now, false, 1)
          if (this.held.length > MAX_HELD)
            this.held.shift()!.frame.close()
        }
      }
    }
    finally {
      frame.close()
    }
  }

  /** Whether another frame may be taken. */
  private get room(): boolean {
    const inFlight = Math.max(MIN_IN_FLIGHT, IN_FLIGHT_MS / 1000 * (this.rate.fps ?? 0))
    return (this.grabber?.busy ?? 0) < MAX_GRABS && this.inFlight.length < inFlight
  }

  /** Sends the pictures held long enough, or `all` of them, or `count` in any case, as long as there is room. */
  private sendHeld(now: number, all = false, count = 0): void {
    const until = all || this.hold === null
      ? Infinity
      : now + this.every / 2 - this.hold - (now - this.calledAt < CALLING_MS
        ? CALL_GRACE_MS
        : 0)
    for (let sent = 0; this.held.length && this.room && (sent < count || this.held[0]!.stamp / 1000 <= until); sent++) {
      const { frame, stamp, late } = this.held.shift()!
      this.grab(now, stamp, frame, late)
      frame.close()
    }
  }

  private drop(): void {
    this.release()
    for (const { frame } of this.held.splice(0))
      frame.close()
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
   * Has Chrome move a hidden video on by the screen's refreshes, off the page's main thread. Otherwise it does so when
   * the video is looked at, and picks the picture for as long ahead as the last look was ago: after a stall of the page
   * by 12 to 20 ms, pictures were skipped for good. Chrome runs the pages of silent hidden tabs at idle priority, and
   * these stall for that long about once a minute. The callback itself never comes in a hidden page.
   */
  private keepMoving(now: number): void {
    const { video, asked } = this
    if (asked && now - asked.at < KEEP_MOVING_MS)
      return
    if (asked)
      video.cancelVideoFrameCallback(asked.id)
    this.asked = {
      id: video.requestVideoFrameCallback(() => {}),
      at: now,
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

  /** `late`: how long after their stamps (µs) pictures typically come up, in ms. */
  private grab(now: number, stamp = now * 1000, frame?: VideoFrame, late = 0): void {
    const video = this.video
    const source = { width: video.videoWidth, height: video.videoHeight }
    const sameSource = this.source?.width === source.width && this.source?.height === source.height
    const size = rawSizeFor(source, this.view, sameSource ? this.size : null, this.bitmaps
      ? Infinity
      : rawMaxPixels(this.rate.fps, this.format))
    if (!size)
      return
    this.size = size
    this.source = source
    let grabber = this.grabber
    if (grabber?.contextLost) {
      grabber.dispose()
      grabber = this.grabber = null
    }
    this.wall.sample()
    const up = this.counts && !video.paused
      ? {
          up: this.wall.of(stamp / 1000),
        }
      : null
    let pending: ReturnType<FrameGrabber['grab']> | null = null
    let bitmap: ImageBitmap | null = null
    try {
      grabber ??= this.grabber = new FrameGrabber()
      if (this.bitmaps)
        bitmap = grabber.bitmap(frame ?? video, size)
      else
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
    if (bitmap) {
      this.send({
        timestamp,
        ...size,
        bitmap,
        age: now - stamp / 1000,
        late,
      })
      // Where it wasn't sent, its texture is free again.
      bitmap.close()
    }
    void pending?.then((grab) => {
      if (!grab || this.closed) {
        grab?.release()
        return
      }
      this.send({
        timestamp,
        ...grab.size,
        format: grab.format,
        data: grab.data.buffer as ArrayBuffer,
        ...up,
      })
      grab.release()
    })
  }
}
