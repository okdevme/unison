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

/**
 * Frames the lag covers on a grid of capture times, about twenty seconds of a film: arrivals spread over 30 ms or so,
 * and their latest come seldom. Each frame later than the lag is shown late once; covering fewer frames, or all but
 * the latest few, held frames back 5 ms less but showed 1 to 3 of 100 late in recordings of the player.
 */
const LAG_WINDOW = 480
/**
 * A grid estimated from the arrivals moves relative to them as it keeps to the earliest, so only recent lateness
 * counts, and the latest few frames of it are shown late rather than holding back all others.
 */
const ARRIVAL_LAG_WINDOW = 120
const ARRIVAL_LAG_OUTLIERS = 2
/**
 * Frames the earliest is taken from, about five seconds of a film: shorter than the lag's window, so the two clocks
 * drifting apart doesn't leave frames later than the earliest of long ago plus `MAX_LAG`, all shown as they come.
 */
const EARLIEST_WINDOW = 120
/** The picture is watched next to the sound of its tab: frames later than this are shown as they come. */
const MAX_LAG = 50
/** Local pictures are drawn this far after their typical arrival, in ms. */
const RAW_LAG = 22
/** Limit each timing correction to a fraction of a refresh, in ms. */
const RAW_STEP = 1
/** Share of the excess lag dropped per frame once frames come more evenly again. */
const LAG_DECAY = 0.02
/**
 * Milliseconds frames may keep coming in a stall and its burst before they count as coming later for good: a seek in
 * the source tab held them up for most of a second.
 */
const MAX_STALL = 1500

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

/** RTP timestamps of video count 90 kHz and wrap around at 32 bits. */
const RTP_PER_MS = 90
const RTP_WRAP = 2 ** 32

/** Milliseconds of the sender's capture clock from RTP timestamps, across their wrap around (every 13 hours). */
export class RtpClock {
  private last: number | null = null
  private ms = 0

  at(rtp: number): number {
    if (this.last !== null) {
      let delta = (rtp - this.last) % RTP_WRAP
      if (delta > RTP_WRAP / 2)
        delta -= RTP_WRAP
      else if (delta < -RTP_WRAP / 2)
        delta += RTP_WRAP
      this.ms += delta / RTP_PER_MS
    }
    this.last = rtp
    return this.ms
  }
}

/**
 * When to show frames that arrive unevenly, in milliseconds. A video captured in a background tab gets its frames
 * handed over on a timer (64 Hz on Windows), although the tab plays them evenly, and the encoder and connection add
 * their own spread of up to 30 ms. The player showed that as judder: a film at 24 fps alternated between one and
 * four refreshes of a 165 Hz screen instead of six and seven.
 *
 * Frames are put on an even grid and held back by a lag that covers how much later than the grid they came recently.
 * The lag grows at once and shrinks slowly, as each change shows as one uneven frame. Frames much later than that (a
 * stall, such as the source tab seeking) are shown as they come, and so are those held up by it, without raising the
 * lag. A frame is never due before it arrives.
 *
 * The grid is best taken from the frames' RTP timestamps, the sender's capture times: unlike the arrivals, they keep
 * to the video's frame rate within a millisecond or two, through the capture timer and the encoder, and across stalls.
 * They are evened out (`FramePacer`) and carried over to the local clock as they are: the sender's clock is the wall
 * clock of the same computer (seeking or changing the playback rate doesn't move it), and the lag takes up the little
 * the two drift apart. Estimating their rate instead was thrown off by the bursts playback starts with. Without them,
 * the grid is estimated from the arrivals themselves, which takes a frame that comes a frame late for a dropped one
 * now and then.
 */
export class FrameSchedule {
  private readonly pacer = new FramePacer(1000)
  private readonly clock = new RtpClock()
  /** The last capture time, evened capture time and grid time, when frames have RTP timestamps. */
  private last: { capture: number, even: number, grid: number } | null = null
  private readonly late: number[] = []
  private lag = 0
  /** When the stall frames are coming in began, if they are. */
  private stall: number | null = null

  constructor(private readonly mode: 'track' | 'raw' = 'track') {}

  /** When to show a frame arriving at `arrival` (ms), stamped `rtp` by its sender if known. */
  due(arrival: number, rtp?: number | null): number {
    const captured = rtp !== undefined && rtp !== null
    const grid = captured
      ? this.captureGrid(arrival, this.clock.at(rtp))
      : this.pacer.next(arrival)
    if (this.mode === 'raw' && captured)
      return this.rawDue(arrival, grid)
    const late = arrival - grid
    // Frames are held at most `MAX_LAG` beyond the earliest of the latest of them. Later ones came in a stall, and the
    // frames held up by it come in a burst until they are on time again: all of them are shown as they come, without
    // raising the lag. A stall that lasts means they come later for good.
    const stalled = this.stall === null
      ? late > this.earliest() + MAX_LAG
      : late > this.lag
    if (!stalled) {
      this.stall = null
    }
    else {
      this.stall ??= arrival
      if (arrival - this.stall < MAX_STALL)
        return arrival
      this.stall = null
      this.late.length = 0
    }
    const [window, outliers] = captured
      ? [LAG_WINDOW, 0]
      : [ARRIVAL_LAG_WINDOW, ARRIVAL_LAG_OUTLIERS]
    this.late.push(late)
    while (this.late.length > window)
      this.late.shift()
    const earliest = this.earliest()
    const sorted = this.late.filter(l => l <= earliest + MAX_LAG).sort((a, b) => a - b)
    const needed = sorted[Math.max(0, sorted.length - 1 - outliers)]!
    this.lag = Math.min(earliest + MAX_LAG, needed >= this.lag
      ? needed
      : this.lag - (this.lag - needed) * LAG_DECAY)
    return Math.max(arrival, grid + this.lag)
  }

  /**
   * Local frames arrive in bursts when a tab wakes up. A single early or late
   * upload must not shift the cadence of the next several seconds. Track the
   * median transit time and leave room for jitter. At 60 fps, drawing about
   * a third of a frame past the next upload keeps the two GPU jobs apart.
   */
  private rawDue(arrival: number, grid: number): number {
    this.late.push(arrival - grid)
    if (this.late.length > EARLIEST_WINDOW)
      this.late.shift()
    const sorted = this.late.toSorted((a, b) => a - b)
    const typical = sorted[sorted.length >> 1]!
    const target = typical + RAW_LAG
    this.lag = this.late.length === 1
      ? target
      : this.lag + Math.max(-RAW_STEP, Math.min(RAW_STEP, target - this.lag))
    return Math.max(arrival, Math.min(arrival + MAX_LAG, grid + this.lag))
  }

  /** How late the earliest of the latest frames came: frames are held at most `MAX_LAG` beyond it. */
  private earliest(): number {
    return Math.min(...this.late.slice(-EARLIEST_WINDOW))
  }

  /**
   * The grid time of a frame captured at `capture`: evened capture times, carried over to the local clock. A gap in
   * the capture times (no frames were captured for a while) starts it over, as late as frames came before.
   */
  private captureGrid(arrival: number, capture: number): number {
    const even = this.pacer.next(capture)
    const last = this.last
    let grid: number
    if (!last || capture <= last.capture || capture - last.capture > MAX_GAP * 1000) {
      const sorted = this.late.toSorted((a, b) => a - b)
      grid = arrival - (sorted[sorted.length >> 1] ?? 0)
    }
    else {
      grid = last.grid + (even - last.even)
    }
    this.last = { capture, even, grid }
    return grid
  }
}
