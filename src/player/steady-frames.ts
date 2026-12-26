/** Times between ticks the length of one is taken from. */
const WINDOW = 60
/** Times this far (share) from the usual one don't count: ticks were left out, or the browser's clock slipped. */
const NEAR = 0.1
/** Told times the ticks are aligned to, by their median: a single one that is off doesn't move the ticks. */
const ALIGNED = 5
/** Times between ticks longer than this (ms) are no ticks left out, but a pause. */
const PAUSE_MS = 100
/**
 * A timer stands in for a tick that is this late (ms, and share of the time between two). At 60 and 75 Hz drawing a little
 * later costs nothing, and at 75 Hz 0.4 % of the pictures were lost with 1 ms, where ticks were told early.
 */
const GRACE = 1
const GRACE_SHARE = 0.25
/**
 * The most a tick may be told early (ms). Firefox counts ticks on by the rate Windows names (75 instead of 74.9 Hz) and only
 * corrects that once it is 2 ms off. With timers standing in 1 ms after the time told, pictures were drawn now before the
 * tick and now after it, and got on the screen a refresh apart: of two videos of 60 fps at 75 Hz, 10 % were lost whenever
 * Firefox had taken the wrong rate.
 */
const EARLY = 2
/**
 * Ticks how early they are told is taken from, and the share of them that came sooner after the time told than what is
 * taken for the tick: they come 0 to 5 ms after it, and by their median pictures were drawn 0.7 ms later than they could be.
 */
const CAME = 15
const SOONEST = 0.25
/** Ticks are predicted this many ahead at most: further from the last one told, the prediction drifts. */
const AHEAD = 8

/** Where animation frames are asked for. */
export interface Frames {
  /** The time between two of them (ms), Infinity while unknown. */
  readonly period: number
  request: (callback: (now: number) => void) => number
  cancel: (id: number) => void
}

/** The page's or the worker's own. */
export const ownFrames: Frames = {
  period: Number.POSITIVE_INFINITY,
  request: callback => requestAnimationFrame(callback),
  cancel: id => cancelAnimationFrame(id),
}

/**
 * Animation frames that come on time in a worker, needed for Firefox. It gets them through a thread of the parent
 * process that all messages between processes go through as well: with two pictures of a tab each passing there 60 times
 * a second, a fifth of the animation frames came 3 to 6 ms late, and pictures drawn in these a refresh later than the
 * others. They are evenly spaced, so a timer runs those that are late, with the time they should have had. In Chrome few
 * are late (2 of 100), and it makes no difference.
 *
 * The ticks go by the times the browser tells, not by those the timers ran: Firefox's clock slips by 2 ms every other
 * second at times, and timers that went on from the ticks before always came first from then on, at the wrong moment.
 */
export class SteadyFrames implements Frames {
  private readonly waiting = new Map<number, (now: number) => void>()
  private id = 0
  private raf = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** The latest tick run. */
  private last = Number.NEGATIVE_INFINITY
  /** The latest ticks the browser told, and the times between those of the latest second or so. */
  private readonly told: number[] = []
  private readonly gaps: number[] = []
  /** How long after the time told the latest ones came. */
  private readonly came: number[] = []
  /** How early ticks are told (ms). */
  early = EARLY
  /** The latest tick told, in line with those before. */
  tick = Number.NEGATIVE_INFINITY
  period = Number.POSITIVE_INFINITY

  /** How long after the time told a timer stands in for a tick (ms). */
  private get grace(): number {
    return Math.min(Math.max(this.early + GRACE, this.period * GRACE_SHARE), this.period / 2)
  }

  /** `after` runs after the callbacks of each tick. */
  constructor(private readonly after: () => void = () => {}) {}

  request(callback: (now: number) => void): number {
    this.waiting.set(++this.id, callback)
    this.arm()
    return this.id
  }

  cancel(id: number): void {
    this.waiting.delete(id)
    if (this.waiting.size)
      return
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.disarm()
  }

  private arm(): void {
    this.raf ||= requestAnimationFrame(this.onFrame)
    if (this.timer !== undefined || this.period === Number.POSITIVE_INFINITY)
      return
    const now = performance.now()
    // The first tick from now that wasn't run yet.
    const ahead = Math.ceil((Math.max(now, this.last + this.period / 2) - this.tick) / this.period)
    const next = this.tick + ahead * this.period
    if (ahead <= AHEAD)
      this.timer = setTimeout(() => this.run(next), next + this.grace - now)
  }

  private disarm(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private readonly onFrame = (now: number): void => {
    this.raf = 0
    this.align(now)
    this.disarm()
    // Otherwise a timer ran this one already.
    if (this.period === Number.POSITIVE_INFINITY || this.tick - this.last > this.period / 2)
      this.run(this.tick)
    else if (this.waiting.size)
      this.arm()
  }

  /** Takes in a tick the browser told. */
  private align(now: number): void {
    const { told, gaps, came } = this
    const gap = now - (told.at(-1) ?? now)
    if (gap > PAUSE_MS)
      told.length = 0
    else if (gap > 0)
      gaps.push(gap)
    told.push(now)
    if (told.length > ALIGNED)
      told.shift()
    if (gaps.length > WINDOW)
      gaps.shift()
    came.push(performance.now() - now)
    if (came.length > CAME)
      came.shift()
    this.early = Math.min(EARLY, Math.max(0, at(came, SOONEST)))
    this.period = gaps.length < WINDOW / 2
      ? Number.POSITIVE_INFINITY
      : tickOf(gaps)
    this.tick = this.period === Number.POSITIVE_INFINITY
      ? now
      : at(told.map(tick => tick + Math.round((now - tick) / this.period) * this.period), 0.5)
  }

  private run(now: number): void {
    this.disarm()
    this.last = now
    const callbacks = [
      ...this.waiting.values(),
    ]
    this.waiting.clear()
    for (const callback of callbacks)
      callback(now)
    this.after()
  }
}

/**
 * The length of a tick, given the times between some of them. Taken from two at a time: Firefox tells ticks in turns too
 * early and too late at times (5.5 and 6.6 ms apart instead of 6.1 each). Not from the shortest: after one that was told
 * late, the next one seems to come early. Either had pictures drawn at wrong moments.
 */
function tickOf(gaps: number[]): number {
  const pairs = gaps.slice(1).map((gap, i) => gaps[i]! + gap)
  const usual = pairs.toSorted((a, b) => a - b)[pairs.length >> 2]!
  const near = pairs.filter(pair => Math.abs(pair - usual) < NEAR * usual)
  return near.reduce((sum, pair) => sum + pair, 0) / near.length / 2
}

/** The value `share` of all `values` are below of. */
function at(values: number[], share: number): number {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length * share)]!
}
