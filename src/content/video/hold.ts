import type { Media } from './media'

/**
 * Tells when a playing video reaches its hold point (`ApplyCommand.holdAt`), before its end: players close, or go on to
 * the next episode, once their video ended. Timed to the point, and to be checked on each 'timeupdate' too, as hidden
 * tabs' timers may run late.
 */
export class HoldPoint {
  /** Where the video is paused before it reaches its end, null if it may play to it. */
  at: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly media: Media,
    /** The video plays on, by itself: neither held up nor about to be paused. */
    private readonly playing: () => boolean,
    /** The video is to be paused now. */
    private readonly reached: () => void,
  ) {}

  check(): void {
    this.clear()
    if (this.at === null || !this.playing())
      return
    const remaining = this.at - this.media.time
    if (remaining > 0) {
      const rate = Math.max(0.1, this.media.video.playbackRate)
      this.timer = setTimeout(() => {
        this.timer = null
        this.check()
      }, (remaining / rate) * 1000)
      return
    }
    this.reached()
  }

  clear(): void {
    if (this.timer !== null)
      clearTimeout(this.timer)
    this.timer = null
  }
}
