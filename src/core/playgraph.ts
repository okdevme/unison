/** The player's clock is this close to the element's when it was read just now, s. */
const FRESH = 0.5
/** The player's position moved this far from the element's progress: a seek, s. */
const JUMP = 2
/** A seek of the player counts as one for at least this long, even with the element paused, ms. */
const SEEK_START_MS = 1500

/** One reading of a player whose element plays a "playgraph": the content with ads stitched in. Seconds. */
export interface PlaygraphReading {
  /** Wall clock, ms. */
  now: number
  /** The player's position in the playgraph; read from a timer of the page, possibly a while ago. */
  playgraph: number
  /** The player's position in the content, read along with `playgraph`. */
  segment: number
  /** The element's time: the playgraph's, exact. */
  element: number
  paused: boolean
}

/**
 * Content position of a player whose element plays the content with ads stitched in (Netflix). The player knows both
 * positions but updates them from timers, every second or so, and only about once a minute in a tab hidden for a
 * while; the element's time is exact. The content position is the element's time less the ads before it: how far the
 * content lags the playgraph, taken whenever the player's times are fresh. A seek moves the player's times at once and
 * the element's a while later (in a hidden tab, not before it plays): until then, the content is where the player is
 * going.
 */
export class PlaygraphClock {
  /** Playgraph less content position. */
  private shift: number | null = null
  /** Content position a seek is going to, until the element gets there. */
  private pending: { time: number, at: number } | null = null
  private last: { playgraph: number, element: number } | null = null

  read(r: PlaygraphReading): { time: number, seeking: boolean } {
    // The player's position moved, and not as the element did since it last moved: its own seek (its controls).
    // Compared with the reading where it last moved, as stale positions don't move at all.
    if (!this.last || r.playgraph !== this.last.playgraph) {
      if (this.last && Math.abs((r.playgraph - this.last.playgraph) - (r.element - this.last.element)) > JUMP
        && Math.abs(r.element - r.playgraph) > JUMP) {
        this.pending = { time: r.segment, at: r.now }
      }
      this.last = { playgraph: r.playgraph, element: r.element }
    }
    const fresh = Math.abs(r.element - r.playgraph) < FRESH
    if (fresh)
      this.pending = null
    if (fresh || this.shift === null)
      this.shift = r.playgraph - r.segment
    if (this.pending) {
      return {
        time: this.pending.time,
        // Paused in a hidden tab, the player leaves the element where it was until it plays: nothing to wait for
        // after a moment. The player pauses the element itself as a seek starts: that is part of the seek.
        seeking: !r.paused || r.now - this.pending.at < SEEK_START_MS,
      }
    }
    return {
      time: Math.max(0, r.element - this.shift),
      seeking: false,
    }
  }

  /** A seek through the player, to `time` in the content. */
  seek(time: number, now: number): void {
    this.pending = { time, at: now }
    this.last = null
  }

  /** The element reached the position of a seek. */
  seeked(): void {
    this.pending = null
  }
}
