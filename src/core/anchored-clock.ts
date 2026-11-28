/** The anchored position and the player's own differ by this much: the player moved on (a seek), s. */
const JUMP = 2

/**
 * Content position of a player whose element's timeline has no fixed relation to the content (Disney+: the element's
 * timeline is rebuilt on every seek, with ads or slates ahead of the content). The player tells its content position
 * from a timer; read along with the element's time when it does, the two make an anchor, from which the element's
 * exact time gives the content's. A seek of the element ends the anchor, until the player tells its position again.
 */
export class AnchoredClock {
  private anchor: { element: number, content: number } | null = null

  /** The player just told its content position `content`, the element being at `element`. */
  anchorAt(element: number, content: number): void {
    this.anchor = { element, content }
  }

  /** The element moves to another position: the anchor no longer holds. */
  invalidate(): void {
    this.anchor = null
  }

  /** `playhead`: the player's content position, possibly a timer's tick old. */
  read(element: number, playhead: number, elementSeeking: boolean): { time: number, seeking: boolean } {
    if (!this.anchor)
      return { time: playhead, seeking: elementSeeking }
    const time = this.anchor.content + (element - this.anchor.element)
    // The player went elsewhere (its own controls) before its element did.
    if (Math.abs(time - playhead) > JUMP)
      return { time: playhead, seeking: true }
    return {
      time: Math.max(0, time),
      seeking: elementSeeking,
    }
  }
}
