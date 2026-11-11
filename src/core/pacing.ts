/** Deltas the frame duration is estimated from: about five seconds of a film. */
const WINDOW = 120
/** Deltas needed before timestamps are evened out at all. */
const MIN_DELTAS = 12
/** A longer gap (pause, stall, seek) starts over from the input. */
const MAX_GAP = 0.25
/** Frames that must all come later than the grid before it moves up to them: about a second of a film. */
const ENVELOPE_WINDOW = 24
/**
 * Share of the smallest lateness of the window the grid moves up by per frame, so it keeps to the earliest inputs
 * even when the estimated duration is a little short. More makes the output follow the jitter again.
 */
const ENVELOPE_RATE = 0.1
/** Frames a gap must exceed (beyond the usual lateness) to be a stall rather than dropped frames. */
const STALL = 2.5
/** Inputs further apart than this many times their mean spacing have frames dropped between them. */
const DROPPED = 1.5
/** Frames closer than this share of a frame come in a burst, held up by a stall. */
const BURST = 0.25
/** Share of the difference the average lateness moves by per frame. */
const LATENESS_RATE = 0.05

/** Frames the lag is chosen from. */
const LAG_WINDOW = 120
/** Frames of the window allowed to come later than the lag: each of them is shown late once. */
const LAG_OUTLIERS = 2
/** The picture is watched next to the sound of its tab: frames later than this are shown as they come. */
const MAX_LAG = 50
/** Share of the excess lag dropped per frame once frames come more evenly again. */
const LAG_DECAY = 0.02

/**
 * Puts uneven frame times on a grid of the estimated frame duration that keeps to the earliest of them: grid times
 * never get later than the input and always increase. Units are those of the input, `unitsPerSecond` of them a second.
 */
export class FramePacer {
  private lastIn: number | null = null
  private lastOut = 0
  /** Recent inputs and how many frames into the run they are, dropped ones included. */
  private readonly samples: { at: number, frame: number }[] = []
  private frame = 0
  /** How much later than the grid inputs come on average. */
  private lateness = 0
  /** The frame duration from before a stall, until there are samples enough again. */
  private known: number | null = null
  /** How much later than the grid the latest inputs came. */
  private readonly recent: number[] = []

  constructor(private readonly unitsPerSecond = 1000) {}

  next(timestamp: number): number {
    const lastIn = this.lastIn
    this.lastIn = timestamp
    if (lastIn === null || timestamp <= lastIn || timestamp - lastIn > MAX_GAP * this.unitsPerSecond)
      return this.restart(timestamp)
    const duration = this.duration()
    if (duration !== null) {
      // A stall: start the grid over from here, then let the frames held up by it through as they come. When the
      // inputs themselves came about as usual, only the grid fell behind them: the duration is wrong (taken from the
      // burst playback starts with), and keeping it would have the grid fall behind again a few frames later.
      if (timestamp - this.lateness - this.lastOut > STALL * duration) {
        return this.restart(timestamp, timestamp - lastIn > STALL * duration
          ? duration
          : null)
      }
      if (timestamp - lastIn < BURST * duration)
        return this.lastOut = timestamp
    }
    // Inputs keep to the grid plus their usual lateness: counting frames from there holds with a spread of up to
    // a frame, where counting from the grid alone takes a late frame for two. Only a gap between the inputs
    // themselves counts as dropped frames, or a miscount would feed the duration and lock onto a wrong one.
    this.frame += duration === null || timestamp - lastIn < DROPPED * this.spacing()
      ? 1
      : Math.max(1, Math.round((timestamp - this.lateness - this.lastOut) / duration))
    this.samples.push({ at: timestamp, frame: this.frame })
    if (this.samples.length > WINDOW)
      this.samples.shift()
    if (duration === null)
      return this.lastOut = timestamp
    let grid = this.lastOut + (this.frame - this.samples.at(-2)!.frame) * duration
    if (grid > timestamp) {
      this.shift(timestamp - grid)
      grid = timestamp
    }
    else if (this.recent.length >= ENVELOPE_WINDOW) {
      const up = Math.min(timestamp - grid, ENVELOPE_RATE * Math.min(...this.recent))
      this.shift(up)
      grid += up
    }
    this.recent.push(timestamp - grid)
    if (this.recent.length > ENVELOPE_WINDOW)
      this.recent.shift()
    this.lateness += (timestamp - grid - this.lateness) * LATENESS_RATE
    return this.lastOut = grid
  }

  /** The grid moved by `by`: recent inputs came that much less late than recorded. */
  private shift(by: number): void {
    for (let i = 0; i < this.recent.length; i++)
      this.recent[i]! -= by
  }

  /** Start the grid over from `timestamp`, keeping a `duration` that still holds. */
  private restart(timestamp: number, duration: number | null = null): number {
    this.samples.length = 0
    this.frame = 0
    this.lateness = 0
    this.recent.length = 0
    this.known = duration
    this.samples.push({ at: timestamp, frame: 0 })
    return this.lastOut = timestamp
  }

  /** Mean time between the recent inputs, dropped frames included. */
  private spacing(): number {
    const first = this.samples[0]!
    const last = this.samples.at(-1)!
    return this.samples.length > 1
      ? (last.at - first.at) / (this.samples.length - 1)
      : this.known ?? Infinity
  }

  /** Frame duration: the slope of the recent inputs over their frame numbers, which their spread hardly moves. */
  private duration(): number | null {
    const n = this.samples.length
    // A slope of few samples is rough: a duration known from before a stall holds better until then.
    if (n <= (this.known === null
      ? MIN_DELTAS
      : WINDOW / 2)) {
      return this.known
    }
    let meanFrame = 0
    let meanAt = 0
    for (const s of this.samples) {
      meanFrame += s.frame / n
      meanAt += s.at / n
    }
    let covariance = 0
    let variance = 0
    for (const s of this.samples) {
      covariance += (s.frame - meanFrame) * (s.at - meanAt)
      variance += (s.frame - meanFrame) ** 2
    }
    return covariance / variance
  }
}

/**
 * When to show frames that arrive unevenly, in milliseconds. A video captured in a background tab gets its frames
 * handed over a few milliseconds early or late (up to two refreshes), although the tab plays them evenly, and the
 * encoder and connection add their own spread. The player showed that as judder: a film at 24 fps alternated
 * between one and four refreshes of a 165 Hz screen instead of six and seven.
 *
 * Frames are put on an even grid (`FramePacer`) and held back by a lag that covers how much later than the grid they
 * came recently, except for the latest few. The lag grows at once and shrinks slowly, as each change shows as one
 * uneven frame. A frame is never due before it arrives.
 */
export class FrameSchedule {
  private readonly pacer = new FramePacer(1000)
  private readonly late: number[] = []
  private lag = 0

  due(arrival: number): number {
    const grid = this.pacer.next(arrival)
    this.late.push(arrival - grid)
    if (this.late.length > LAG_WINDOW)
      this.late.shift()
    const sorted = this.late.toSorted((a, b) => a - b)
    const needed = Math.min(MAX_LAG, sorted[Math.max(0, sorted.length - 1 - LAG_OUTLIERS)]!)
    this.lag = needed >= this.lag
      ? needed
      : this.lag - (this.lag - needed) * LAG_DECAY
    return Math.max(arrival, grid + this.lag)
  }
}
