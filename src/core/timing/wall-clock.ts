/** Samples the average is taken over: about ten seconds of a video. */
const SAMPLES = 600

/**
 * The time of day in fractions of a millisecond, the same in all processes. `performance.timeOrigin` isn't: Firefox takes
 * it once in each process, and two of them were up to 1.5 ms apart. `Date.now()` is the same everywhere but has whole
 * milliseconds only, so this averages how far it is from `performance.now()`.
 */
export class WallClock {
  private offset = 0
  private count = 0

  /** Takes a sample: call it often, e.g. for each frame. */
  sample(now = performance.now(), date = Date.now()): void {
    this.count = Math.min(this.count + 1, SAMPLES)
    this.offset += (date - now - this.offset) / this.count
  }

  /** Time of day (ms since 1970) at `now` of this process's `performance.now()`. */
  of(now: number): number {
    return now + this.offset
  }

  /** The other way round. */
  local(at: number): number {
    return at - this.offset
  }
}
