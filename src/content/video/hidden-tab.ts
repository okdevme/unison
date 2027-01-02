import type { UserEventKind } from '@/core/types'

/** Pages that pause their video when their tab is hidden do so within tens of ms, as those that play it when shown, ms. */
const SWITCH_MS = 500
/** Some only look at muted ones, every 2 s (Yahoo), and timers of hidden tabs may come another second later, ms. */
const LOOK_MS = 3500
/** Players that don't want to play in a hidden tab pause again this soon after they were played, ms. */
const REFUSAL_MS = 1000
/** Most of them do so at once (60 to 200 ms), others look once a second, and the video plays in between, ms. */
const AT_ONCE_MS = 300
/** The same for a page that paused its video as it was hidden: some look again every now and then. */
const WATCHED_REFUSAL_MS = 2500
/** A player that refuses this often in a row, each time at once, is believed. */
const MAX_REFUSALS = 5
/** Not silent for Chrome, yet inaudible. */
const WHISPER = 1e-6

/**
 * Videos play on while their tab is hidden: the user watches another one, or the Unison Player. Some pages pause them
 * then, and so does Chrome, every few seconds, for those that had no sound since they were loaded.
 */
export class HiddenTab {
  /** When the tab was last hidden or shown. */
  private switchedAt = 0
  /** The video played with sound since it was loaded, or passes for it. */
  private heard = false
  /** When Unison last played the video. */
  private playedAt = 0
  /** The page paused its video as the tab was hidden. */
  private watched = false
  private refusals = 0

  constructor(
    private readonly video: HTMLVideoElement,
    /** The browser paused the video, as it may not have sound yet. */
    private readonly silenced: () => void,
    signal: AbortSignal,
  ) {
    document.addEventListener('visibilitychange', () => {
      this.switchedAt = Date.now()
      this.refusals = 0
      this.watched = false
      this.keepPlaying()
    }, { capture: true, signal })
    for (const type of ['playing', 'volumechange'])
      video.addEventListener(type, () => this.keepPlaying(), { signal })
    video.addEventListener('loadstart', () => (this.heard = false), { signal })
    this.keepPlaying()
  }

  /** Unison plays the video. */
  onCommand(): void {
    this.playedAt = Date.now()
  }

  /**
   * Whether a play or pause happening now is the page's or the browser's, about its tab. The user reaches videos in hidden
   * tabs too: with media keys, those with sound, and in a picture-in-picture window.
   */
  causes(kind: UserEventKind, lastPressAt: number): boolean {
    const now = Date.now()
    // Presses before belong to the switch (Ctrl+Tab).
    if (lastPressAt > this.switchedAt)
      return false
    const left = kind === 'pause' && document.hidden
    const silent = left && this.video.muted && !this.inPicture
    if (now - this.switchedAt < (silent ? LOOK_MS : SWITCH_MS)) {
      // Otherwise it may have been Chrome.
      this.watched ||= left && (this.heard || !import.meta.env.CHROME)
      return true
    }
    if (!left || this.inPicture)
      return false
    const refused = now - this.playedAt < (this.watched ? WATCHED_REFUSAL_MS : REFUSAL_MS)
    this.refusals = now - this.playedAt < AT_ONCE_MS
      ? this.refusals + 1
      : 0
    return (refused || (silent && this.watched) || (import.meta.env.CHROME && !this.heard)) && this.refusals <= MAX_REFUSALS
  }

  /** Firefox doesn't tell of its picture-in-picture window. */
  private get inPicture(): boolean {
    return import.meta.env.CHROME && this.video.matches(':picture-in-picture')
  }

  /**
   * Chrome doesn't pause videos that had sound once. A muted one gets it for no time at all: the page only ever sees its
   * own settings. Only once the user clicked something in the page: Chrome pauses it otherwise.
   */
  private keepPlaying(): void {
    const v = this.video
    if (v.paused || this.heard)
      return
    const { muted, volume } = v
    if (!muted && volume > 0) {
      this.heard = true
      return
    }
    if (!import.meta.env.CHROME || !navigator.userActivation?.hasBeenActive)
      return
    this.heard = true
    v.volume = WHISPER
    v.muted = false
    v.muted = muted
    v.volume = volume
    if (v.paused) {
      this.heard = false
      this.silenced()
    }
  }
}
