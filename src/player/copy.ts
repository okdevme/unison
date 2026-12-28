import type { Beat, Look } from '@/core/copy/follow'
import type { CopyClock, CopyOp } from '@/core/copy/protocol'
import { correction, covers, IN_BEAT, lateInBeat, lateness, MAX_FIX, MAX_OFF, periodOf } from '@/core/copy/follow'
import { WallClock } from '@/core/timing/wall-clock'

/** A copy begins to play once it has at least this much (s) after where its video is. */
const AHEAD = 0.5
/**
 * Pictures looked at to tell how far the copy is from its video, or just the first few of them if it is far away, and how
 * long until the next look (ms).
 */
const LOOKS = 30
const FIRST_LOOKS = 6
const FAR_MS = 60
const LOOK_AGAIN_MS = 3000
/** The video was moved if it is this far (ms) from where it would have been. */
const JUMP_MS = 40
/** A copy standing still shows the video's picture if it isn't further from it than this (s). */
const SAME_PICTURE = 0.004
/** Until a seek has been timed, it is expected to take this long (ms). */
const SEEK_MS = 150
/** Without room for more, it is tried again after this long (ms). */
const FULL_RETRY_MS = 500
/** What is buffered is kept up to this far (s) before the video when there is no room. */
const KEEP_BEHIND = 2
/** The copy may show nothing, or not go on, for this long (ms) while its video does. */
const PATIENCE_MS = 4000
/** The file loaded is the tab's if it is as long, up to this much (s). */
const SAME_LENGTH = 0.1
const HAVE_METADATA = 1
const HAVE_CURRENT_DATA = 2
const HAVE_FUTURE_DATA = 3

/** Whether this browser gains from copies of the videos: Firefox (see `installTap`). */
export function showsCopies(): boolean {
  return 'mozCaptureStream' in HTMLMediaElement.prototype
    && 'requestVideoFrameCallback' in HTMLVideoElement.prototype
    && typeof MediaSource !== 'undefined'
}

/** Those playing, in the order they were made. */
const copies = new Set<CopyPicture>()

/** How long (ms) the screen shows a picture at least, by the times of animation frames. */
function refreshOf(times: readonly number[]): number {
  const gaps = times.slice(1).map((time, i) => time - times[i]!).sort((a, b) => a - b)
  return gaps[gaps.length >> 1] ?? 1000 / 60
}

/**
 * A copy of a tab's video, played in step with it, without its sound: fed with what the page appends to its own
 * (`src/content/page-world/tap.ts`), and kept at the same time as the video by small changes of its speed.
 */
export class CopyPicture {
  readonly element = document.createElement('video')
  private readonly abort = new AbortController()
  private readonly wall = new WallClock()
  private port: MessagePort | null = null
  private clock: CopyClock | null = null
  /** Without `media`, the video is a file of its own. */
  private source: { media: MediaSource | null, url: string, buffer: SourceBuffer | null } | null = null
  /** What is still to be appended. */
  private queue: CopyOp[] = []
  private retry: ReturnType<typeof setTimeout> | undefined
  /** The page told the end of the video. */
  private complete = false
  /** When its latest pictures were shown, less their own times (ms). */
  private shifts: number[] = []
  /** When its pictures are due, once known for sure. */
  private beat: Beat | null = null
  private first: Look | null = null
  /** How long (ms) the screen shows a picture at least. */
  private refreshes: number[] = []
  private look: number | null = null
  private frame: number | null = null
  private lookTimer: ReturnType<typeof setTimeout> | undefined
  /** The speed is changed by this factor for a moment. */
  private fix = 1
  private fixTimer: ReturnType<typeof setTimeout> | undefined
  /** Started by then: it is ahead of its video. */
  private startTimer: ReturnType<typeof setTimeout> | undefined
  private seekedAt = 0
  private seekTakes = SEEK_MS
  private isShown = false
  private patience: ReturnType<typeof setTimeout> | undefined
  private closed = false

  constructor(
    /** The copy shows the picture of the video. */
    private readonly onShown: () => void,
    /** It can't (any more): what it showed last stays until it is closed. */
    private readonly onFailed: () => void,
  ) {
    const el = this.element
    el.muted = true
    el.playsInline = true
    el.disablePictureInPicture = true
    el.preload = 'auto'
    el.className = 'size-full object-contain'
    el.draggable = false
    const { signal } = this.abort
    for (const type of [
      'canplay',
      'progress',
      'playing',
      'waiting',
      'timeupdate',
    ])
      el.addEventListener(type, () => this.step(), { signal })
    el.addEventListener('seeked', () => {
      this.seekTakes = (this.seekTakes + performance.now() - this.seekedAt) / 2
      this.lookAnew()
      this.step()
    }, { signal })
    el.addEventListener('error', () => this.fail(), { signal })
    document.addEventListener('visibilitychange', () => {
      this.lookAnew()
      this.step()
    }, { signal })
    this.expect(false)
    copies.add(this)
  }

  /** What the page appends comes through `port`. */
  receive(port: MessagePort): void {
    this.port = port
    port.onmessage = ({ data }: MessageEvent<CopyOp>) => this.take(data)
  }

  /** The tab's video is the file at `url`, `duration` seconds long: it is loaded once more. */
  load(url: string, duration: number): void {
    this.drop()
    const source: CopyPicture['source'] = this.source = {
      media: null,
      url,
      buffer: null,
    }
    this.element.addEventListener('loadedmetadata', () => {
      // Without the page's cookies, a server may send something else.
      if (this.source === source && Math.abs(this.element.duration - duration) > SAME_LENGTH)
        this.fail()
    }, { once: true, signal: this.abort.signal })
    this.element.src = url
  }

  /** Where the tab's video is. */
  follow(clock: CopyClock): void {
    const before = this.clock
    this.clock = clock
    if (before && (before.still !== clock.still || before.rate !== clock.rate || (!clock.still && Math.abs(this.off(before, clock)) > JUMP_MS)))
      this.lookAnew()
    this.step()
  }

  /** Nothing follows: the picture stands still. */
  stop(): void {
    if (this.closed)
      return
    this.closed = true
    copies.delete(this)
    this.abort.abort()
    this.port?.close()
    this.queue = []
    clearTimeout(this.patience)
    clearTimeout(this.retry)
    clearTimeout(this.fixTimer)
    this.halt()
  }

  close(): void {
    this.stop()
    this.drop()
  }

  private off(before: CopyClock, now: CopyClock): number {
    return (now.time - this.at(now.at, before)) * 1000
  }

  /** Where the video is at `at` (time of day), as `clock` has it. */
  private at(at: number, clock: CopyClock): number {
    return clock.still
      ? clock.time
      : clock.time + (at - clock.at) / 1000 * clock.rate
  }

  private take(op: CopyOp): void {
    if (this.closed)
      return
    if (op.op === 'source') {
      this.drop()
      this.open(String(op.type))
    }
    else if (op.op === 'none') {
      this.drop()
    }
    else if (this.source) {
      this.queue.push(op)
      this.pump()
    }
  }

  private open(type: string): void {
    const media = new MediaSource()
    const source: NonNullable<CopyPicture['source']> = this.source = {
      media,
      url: URL.createObjectURL(media),
      buffer: null,
    }
    media.addEventListener('sourceopen', () => {
      if (this.source !== source || source.buffer)
        return
      try {
        source.buffer = media.addSourceBuffer(type)
      }
      catch {
        this.fail()
        return
      }
      source.buffer.addEventListener('updateend', () => {
        if (this.source !== source)
          return
        this.pump()
        this.step()
      })
      this.pump()
    })
    this.element.src = source.url
  }

  /** Forgets the source: the copy shows nothing until the next. */
  private drop(): void {
    this.queue = []
    this.complete = false
    clearTimeout(this.retry)
    this.lookAnew()
    if (!this.source)
      return
    if (this.source.media)
      URL.revokeObjectURL(this.source.url)
    this.source = null
    this.element.removeAttribute('src')
    this.element.load()
  }

  private fail(): void {
    if (!this.closed)
      this.onFailed()
  }

  /** Whether the copy does what it should: if it doesn't for too long, it failed. */
  private expect(fine: boolean): void {
    if (fine) {
      clearTimeout(this.patience)
      this.patience = undefined
    }
    else {
      this.patience ??= setTimeout(() => this.fail(), PATIENCE_MS)
    }
  }

  /** Appends what came, one after the other. */
  private pump(): void {
    const { media, buffer } = this.source ?? {}
    if (!media || !buffer)
      return
    while (this.queue.length && !buffer.updating) {
      const op = this.queue[0]!
      try {
        this.apply(media, buffer, op)
      }
      catch (error) {
        if ((error as { name?: string } | null)?.name === 'QuotaExceededError')
          this.makeRoom(buffer)
        else
          this.fail()
        return
      }
      this.queue.shift()
    }
  }

  private apply(media: MediaSource, buffer: SourceBuffer, op: CopyOp): void {
    switch (op.op) {
      case 'append':
        if (buffer.timestampOffset !== op.offset)
          buffer.timestampOffset = op.offset
        if (buffer.appendWindowStart !== op.from || buffer.appendWindowEnd !== op.to) {
          buffer.appendWindowStart = 0
          buffer.appendWindowEnd = op.to
          buffer.appendWindowStart = op.from
        }
        buffer.appendBuffer(op.data)
        this.complete = false
        break
      case 'remove':
        if (op.to > op.from)
          buffer.remove(op.from, op.to)
        break
      case 'type':
        buffer.changeType(op.type)
        break
      case 'abort':
        buffer.abort()
        break
      case 'end':
        this.complete = true
        if (media.readyState === 'open')
          media.endOfStream()
        break
    }
  }

  private makeRoom(buffer: SourceBuffer): void {
    const until = this.element.currentTime - KEEP_BEHIND
    if (buffer.buffered.length && buffer.buffered.start(0) < until) {
      buffer.remove(0, until)
      return
    }
    clearTimeout(this.retry)
    this.retry = setTimeout(() => this.pump(), FULL_RETRY_MS)
  }

  /** Has the copy do what its video does. */
  private step(): void {
    this.wall.sample()
    if (this.closed)
      return
    const { clock } = this
    // Nobody sees it, or its video has no picture either: that isn't its fault.
    const fine = document.hidden
      ? (this.halt(), true)
      : !!clock && this.loaded && this.keepUp(clock)
    this.expect(fine || !!clock?.waiting)
  }

  /** The copy can be told where to go. */
  private get loaded(): boolean {
    return !!this.source && (this.source.media
      ? !!this.source.buffer
      : this.element.readyState >= HAVE_METADATA)
  }

  /** Whether what comes at `time` is there, and enough after it to begin to play. */
  private covers(time: number, clock: CopyClock): boolean {
    // Files are loaded from where the copy is.
    if (!this.source?.media)
      return true
    const { buffered, paused } = this.element
    // Once it plays, it goes on for as long as there is something.
    const until = clock.still || !paused
      ? time
      : time + AHEAD * clock.rate
    return covers(buffered, time, until) || (this.complete && covers(buffered, time - AHEAD, time - AHEAD))
  }

  /** Returns whether the copy is where its video is, or on its way there. */
  private keepUp(clock: CopyClock): boolean {
    const el = this.element
    const time = this.at(this.wall.of(performance.now()), clock)
    if (!this.covers(time, clock)) {
      this.halt()
      return false
    }
    if (clock.still) {
      this.halt()
      this.setFix(1)
      if (el.seeking)
        return false
      if (Math.abs(el.currentTime - time) > SAME_PICTURE && Math.abs(this.sought - time) > SAME_PICTURE) {
        this.seek(time)
        return false
      }
      if (el.readyState < HAVE_CURRENT_DATA)
        return false
      this.show()
      return true
    }
    this.sought = -1
    if (el.seeking)
      return false
    if (el.paused) {
      const ahead = (el.currentTime - time) * 1000 / clock.rate
      if (Math.abs(ahead) > MAX_FIX) {
        this.seekAhead(clock)
        return false
      }
      if (ahead > 0) {
        clearTimeout(this.startTimer)
        this.startTimer = setTimeout(() => this.step(), ahead)
        return this.isShown
      }
      this.setFix(1)
      el.play().catch(() => {})
    }
    this.setRate()
    this.watch()
    return el.readyState >= HAVE_FUTURE_DATA && this.isShown
  }

  /** Where the copy was sent while its video stood still: a video needn't stop exactly there. */
  private sought = -1

  /** To where the playing video will be by then. */
  private seekAhead(clock: CopyClock): void {
    this.halt()
    this.seek(this.at(this.wall.of(performance.now()) + this.seekTakes, clock))
  }

  private seek(time: number): void {
    this.sought = time
    this.seekedAt = performance.now()
    this.element.currentTime = time
    this.lookAnew()
  }

  private halt(): void {
    clearTimeout(this.startTimer)
    this.element.pause()
    this.lookAnew()
  }

  private setRate(): void {
    const rate = (this.clock?.rate ?? 1) * this.fix
    if (this.element.playbackRate !== rate)
      this.element.playbackRate = rate
  }

  private setFix(factor: number, ms = 0): void {
    clearTimeout(this.fixTimer)
    this.fix = factor
    this.setRate()
    if (ms) {
      this.fixTimer = setTimeout(() => {
        this.setFix(1)
        this.lookAnew()
        this.watch()
      }, ms)
    }
  }

  /** What was seen of the copy's pictures so far no longer counts. */
  private lookAnew(): void {
    this.shifts = []
    this.beat = this.first = null
    clearTimeout(this.lookTimer)
    this.lookTimer = undefined
    if (this.look !== null)
      this.element.cancelVideoFrameCallback(this.look)
    this.look = null
  }

  /**
   * Has Firefox look for a new picture at each refresh of the screen: on its own, it does when the video's time moves
   * on, every 40 ms, and told a film's pictures up to that much late.
   */
  private refresh(): void {
    this.frame ??= requestAnimationFrame((now) => {
      this.frame = null
      this.refreshes.push(now)
      if (this.look !== null)
        this.refresh()
    })
  }

  /** Looks at the next pictures of the playing copy, and puts it right if it is off. */
  private watch(): void {
    const el = this.element
    if (this.look !== null || this.lookTimer !== undefined || this.fix !== 1 || el.paused || el.seeking || this.closed)
      return
    if (!this.shifts.length)
      this.refreshes = []
    this.refresh()
    this.look = el.requestVideoFrameCallback((_, { expectedDisplayTime, mediaTime, presentedFrames }) => {
      this.look = null
      const { clock } = this
      this.wall.sample()
      if (!clock || clock.still || el.paused || el.seeking || this.fix !== 1)
        return
      const time = mediaTime * 1000 / clock.rate
      this.shifts.push(expectedDisplayTime - time)
      const { late: shift, within } = lateness(this.shifts, refreshOf(this.refreshes))
      // Less that of the video.
      const off = shift - (this.wall.local(clock.at) - clock.time * 1000 / clock.rate)
      if (Math.abs(off) <= MAX_FIX)
        this.show()
      if (this.shifts.length < FIRST_LOOKS || (this.shifts.length < LOOKS && Math.abs(off) < FAR_MS)) {
        this.watch()
        return
      }
      this.shifts = []
      const beat = this.beatOf({ time, count: presentedFrames }, shift)
      // Put into a beat that was only guessed, a copy was moved back and forth for good at 60 Hz.
      this.beat = within <= IN_BEAT
        ? beat
        : null
      const late = this.lateInBeat(off)
      const right = late === null
        ? correction(off, MAX_OFF + within)
        : correction(off - late, IN_BEAT)
      if (right === 'seek') {
        this.seekAhead(clock)
      }
      else if (right) {
        this.setFix(right.rate, right.ms)
      }
      else {
        this.lookTimer = setTimeout(() => {
          this.lookTimer = undefined
          this.watch()
        }, LOOK_AGAIN_MS)
      }
    })
  }

  private beatOf(picture: Look, shift: number): Beat | null {
    this.first ??= picture
    const period = periodOf(this.first, picture)
    // Some weren't decoded, or they don't come evenly: counted anew.
    if (period === null)
      this.first = picture
    return period
      ? { at: picture.time + shift, period }
      : null
  }

  /**
   * How late the copy should be to come half a picture after another one, every second one of them. With their pictures 2
   * to 5 ms apart, some came to the screen together and others didn't, and the page was put together unevenly: a jitter of
   * 3.0 to 3.9 ms at 144 and 165 Hz instead of 2.0.
   */
  private lateInBeat(off: number): number | null {
    const { beat } = this
    if (!beat)
      return null
    const same = [...copies].filter(({ beat: other }) => other && Math.abs(other.period / beat.period - 1) < 0.0001)
    const place = same.indexOf(this)
    return place % 2
      ? lateInBeat(off, beat, same[0]!.beat!)
      : null
  }

  private show(): void {
    if (this.isShown || this.closed)
      return
    this.isShown = true
    this.onShown()
  }
}
