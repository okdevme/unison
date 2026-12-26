/**
 * Frames stamped further from the moment they were picked up than this (µs) start the stamps over from there: the
 * video was paused, stalled, or its clock drifted from the wall clock. Frames are picked up up to about 60 ms apart in
 * hidden tabs although they play 42 ms apart, so this must stay well above that spread.
 */
const MAX_DRIFT = 150_000
/** Frames their typical lateness is taken from: about a second. */
const WINDOW = 60

/**
 * Stamps the frames a video shows with when it showed them, on the wall clock, from their media times: a hidden tab
 * makes them current up to 20 ms late or early, so the time they are picked up is uneven, while their media times are
 * exact. Each frame is stamped once: picking up the same frame again returns null.
 *
 * Stamps follow media time scaled by playback rate. For tracks they stay at or before pickup. The local queue
 * can schedule an early picture for later, so a burst needn't shift every subsequent stamp. A large discontinuity
 * starts the clock over at pickup, for the local queue as late as pictures usually are.
 */
export class FrameStamps {
  private last: { media: number, stamp: number } | null = null
  /** How long after its stamp each of the latest frames was picked up (µs). */
  private readonly late: number[] = []

  constructor(private readonly mode: 'track' | 'raw' = 'track') {}

  /** How long after its stamp a frame is typically picked up (µs): stamps go on from when the first one was. */
  get lateness(): number {
    return this.late.toSorted((a, b) => a - b)[this.late.length >> 1] ?? 0
  }

  /** Stamp (µs) of a frame at `media` (µs) playing at `rate`, picked up at `now` (µs); null if it was stamped. */
  stamp(media: number, rate: number, now: number): number | null {
    const last = this.last
    if (last && media === last.media)
      return null
    const raw = this.mode === 'raw'
    // Raw stamps that run ahead since a burst go on like that, so only leaving their usual lateness counts: otherwise
    // the clocks' drift (some 70 ms an hour) started them over in the middle of a film.
    const usual = raw
      ? this.lateness
      : 0
    let stamp: number | null = null
    if (last && rate > 0) {
      const step = (media - last.media) / rate
      const next = last.stamp + step
      const off = now - next - usual
      if (step > 0 && off <= MAX_DRIFT && (!raw || off >= -MAX_DRIFT)) {
        stamp = raw
          ? next
          : Math.min(next, now)
      }
    }
    if (stamp === null) {
      // As late as before: starting at `now`, stamps that ran ahead would go back in time.
      stamp = now - usual
      this.late.length = 0
    }
    this.late.push(now - stamp)
    if (this.late.length > WINDOW)
      this.late.shift()
    this.last = { media, stamp }
    return stamp
  }
}

/** Pictures the line through their pick-ups is laid through: two seconds at 60 fps. */
const COUNTED_WINDOW = 120
/** Pictures needed before stamps follow the line: a line through few of them is rough. */
const MIN_COUNTED = 12
/** Pictures picked up further from the line than this (ms) and this many of their durations start over. */
const MAX_OFF_MS = 50
const MAX_OFF_FRAMES = 1.5

/**
 * Stamps pictures whose media times aren't known (Firefox) with when they came up, from how many the video has shown:
 * they come evenly, but are picked up some ms late, now and then most of a picture. Stamped with their pick-ups, the
 * player took such a gap for a dropped picture, its idea of their rate was off by a percent for two seconds, and it no
 * longer drew the pictures of two videos in the same animation frame (`Beats`).
 */
export class CountedStamps {
  /** Pictures shown when each of the latest was picked up (at playback rate 1), and when that was (ms). */
  private readonly samples: { shown: number, at: number }[] = []
  private count = Number.NaN

  /** Stamp (ms) of the picture up once `count` were shown, picked up at `now` (ms), playing at `rate`. */
  stamp(count: number, rate: number, now: number): number {
    const step = (count - this.count) / rate
    this.count = count
    // The same picture taken again, or the counter doesn't tell.
    if (step === 0)
      return now
    const last = this.samples.at(-1)
    if (!last || !(step > 0 && step < Infinity)) {
      this.samples.splice(0, Infinity, { shown: 0, at: now })
      return now
    }
    const shown = last.shown + step
    const before = this.line()
    if (before && Math.abs(now - before.at(shown)) > Math.max(MAX_OFF_MS, MAX_OFF_FRAMES * before.period)) {
      this.samples.splice(0, Infinity, { shown: 0, at: now })
      return now
    }
    this.samples.push({ shown, at: now })
    if (this.samples.length > COUNTED_WINDOW)
      this.samples.shift()
    return this.line()?.at(shown) ?? now
  }

  /** The line closest to the latest pick-ups. */
  private line(): { period: number, at: (shown: number) => number } | null {
    const n = this.samples.length
    if (n < MIN_COUNTED)
      return null
    let meanShown = 0
    let meanAt = 0
    for (const s of this.samples) {
      meanShown += s.shown / n
      meanAt += s.at / n
    }
    let covariance = 0
    let variance = 0
    for (const s of this.samples) {
      covariance += (s.shown - meanShown) * (s.at - meanAt)
      variance += (s.shown - meanShown) ** 2
    }
    const period = covariance / variance
    return {
      period,
      at: shown => meanAt + (shown - meanShown) * period,
    }
  }
}
