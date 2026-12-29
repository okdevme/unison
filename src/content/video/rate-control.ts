import { ticks } from '@/content/ticks'

/** How long an expected 'ratechange' caused by Unison is waited for, ms. */
const EXPECT_MS = 2000
/** How often a rate held for a time (`ApplyCommand.rateFor`) checks whether that time is over, ms. */
const RATE_FOR_TICK_MS = 10

/** The playback rate of a video: sets it, and tells Unison's changes from the user's and the page's. */
export class RateControl {
  /** The rate without drift correction, null until known. */
  base: number | null = null
  /** The page puts its own rate back: Unison's hands are off it. */
  locked = false
  private expected = 1
  private expectedUntil = 0
  private lastSetAt = 0
  /** A rate held for a time (`ApplyCommand.rateFor`). */
  private timed: { stop: () => void } | null = null

  constructor(private readonly video: HTMLVideoElement) {}

  set(rate: number): void {
    const v = this.video
    if (!this.locked && Math.abs(v.playbackRate - rate) > 1e-3) {
      const now = Date.now()
      this.expectedUntil = now + EXPECT_MS
      this.expected = rate
      this.lastSetAt = now
      v.playbackRate = rate
    }
    else {
      this.expected = rate
    }
  }

  /** Sets a rate, for `duration` ms if given (`ApplyCommand.rateFor`). It replaces a timed one. */
  command(rate: number, duration = 0): void {
    const now = Date.now()
    this.endTimed()
    this.set(rate)
    if (duration > 0 && !this.locked)
      this.startTimed(now + duration)
  }

  /** The element's rate changed ('ratechange'). Returns whether the user did it: theirs is kept. */
  changed(): boolean {
    const rate = this.video.playbackRate
    const now = Date.now()
    // Several commands may change the rate at once: each of their events shows the last rate.
    if (this.expectedUntil > now && Math.abs(rate - this.expected) < 1e-3)
      return false
    if (now - this.lastSetAt < EXPECT_MS && Math.abs(rate - this.expected) > 1e-3) {
      // The site reverted our rate change: stop touching playbackRate on this element.
      this.locked = true
      this.expectedUntil = 0
      return false
    }
    this.endTimed()
    this.expected = rate
    this.base = rate
    return true
  }

  /** Drops drift correction, keeping the base rate. */
  dispose(): void {
    this.endTimed()
    if (!this.locked && this.base !== null && Math.abs(this.video.playbackRate - this.base) > 1e-3)
      this.video.playbackRate = this.base
  }

  /**
   * Goes back to the base rate at `until` (`ApplyCommand.rateFor`). Ticks keep time in hidden tabs too, whose own
   * timers fire once a second, which would carry the video too far.
   */
  private startTimed(until: number): void {
    this.timed = ticks(RATE_FOR_TICK_MS, () => {
      if (Date.now() < until)
        return
      this.endTimed()
      this.set(this.base ?? 1)
    })
  }

  /** Stops waiting to go back to the base rate, keeping the rate as it is. */
  private endTimed(): void {
    this.timed?.stop()
    this.timed = null
  }
}
