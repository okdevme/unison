/**
 * Frames stamped further behind the moment they were picked up than this (µs) start the stamps over from there: the
 * video was paused, stalled, or its clock drifted from the wall clock. Frames are picked up up to about 60 ms apart in
 * hidden tabs although they play 42 ms apart, so this must stay well above that spread.
 */
const MAX_BEHIND = 150_000

/**
 * Stamps the frames a video shows with when it showed them, on the wall clock, from their media times: a hidden tab
 * makes them current up to 20 ms late or early, so the time they are picked up is uneven, while their media times are
 * exact. Each frame is stamped once: picking up the same frame again returns null.
 *
 * Stamps follow the media times scaled by the playback rate, never get later than the moment a frame was picked up,
 * and so keep to the earliest pick ups. A seek, a pause or a wrong guess starts them over from the moment of pick up.
 */
export class FrameStamps {
  private last: { media: number, stamp: number } | null = null

  /** Stamp (µs) of a frame at `media` (µs) playing at `rate`, picked up at `now` (µs); null if it was stamped. */
  stamp(media: number, rate: number, now: number): number | null {
    const last = this.last
    if (last && media === last.media)
      return null
    let stamp = now
    if (last && rate > 0) {
      const step = (media - last.media) / rate
      const next = last.stamp + step
      if (step > 0 && now - next <= MAX_BEHIND)
        stamp = Math.min(next, now)
    }
    this.last = { media, stamp }
    return stamp
  }
}
