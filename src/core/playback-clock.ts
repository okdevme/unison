/** How long a reading counts, ms. */
const WINDOW_MS = 2000
/** Readings further behind than this (s) aren't late: the video stood still, or was moved. */
const MAX_LATE = 0.06

/**
 * Where a playing video is, from readings of its `currentTime`. Firefox moves that on only every 40 ms, so a reading is
 * up to 40 ms behind the sound and picture, by a different amount each time. Two videos compared by such readings seemed
 * to drift apart, and were sped up and slowed down by turns, although they kept together.
 *
 * No reading is ahead of the video: the furthest one of the latest is the closest, carried on at the playback rate.
 */
export class PlaybackClock {
  private readings: { time: number, at: number }[] = []
  private rate = 1

  /** The video's time (s) at `at` (ms), which reads `time` then and plays at `rate`. */
  read(time: number, at: number, rate: number): number {
    const carried = this.carried(at)
    if (carried - time > MAX_LATE) {
      this.readings = []
    }
    else if (rate !== this.rate) {
      this.readings = this.readings.length
        ? [
            { time: carried, at },
          ]
        : []
    }
    this.rate = rate
    this.readings = this.readings.filter(reading => at - reading.at <= WINDOW_MS)
    this.readings.push({ time, at })
    return this.carried(at)
  }

  /** The video doesn't play, or goes elsewhere: what comes next has nothing to do with the readings so far. */
  reset(): void {
    this.readings = []
  }

  private carried(at: number): number {
    return Math.max(...this.readings.map(reading => reading.time + (at - reading.at) / 1000 * this.rate))
  }
}
