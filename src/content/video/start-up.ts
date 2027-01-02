import type { Resume } from './reload'
import type { ApplyCommand } from '@/core/types'
import { redirect } from './reload'

/** How long after loading a video a player may still put it elsewhere, ms: BitChute's does so three times in 4 s. */
const UNTOUCHED_MS = 10_000
/** A player that has just loaded its video is done once it has done nothing for this long, ms: some play it only then. */
export const START_UP_QUIET_MS = 1500

/** Nothing in the page was pressed since it was loaded. Playing is up to the user everywhere else, whatever plays it. */
function untouched(): boolean {
  return navigator.userActivation?.hasBeenActive === false
}

/**
 * Players put a video they load where they like, which is where it was left the last time or the start, and may play
 * it: once it has loaded, and some again a little later. That isn't the user's doing, and Unison puts it right, if it
 * told where the video is to be. Until something is pressed.
 */
export class StartUp {
  /** The video was bound before it had loaded anything, and its player isn't done since. */
  loading: boolean
  /** Where Unison wants the video. */
  wanted: Resume | null = null
  /** The player has put the video elsewhere since Unison, or the user, last moved it (`PlaybackReport.strayed`). */
  moved = false
  private until = Date.now() + UNTOUCHED_MS

  constructor(
    private readonly video: HTMLVideoElement,
    /** Not for players driven through the page's world, which tell of their position themselves. */
    private readonly applies: boolean,
  ) {
    this.loading = applies && video.readyState < 1
  }

  /** What the player does with the position, or to play the video, is its own doing. */
  get active(): boolean {
    return this.applies && !!this.wanted && (this.loading || this.fresh)
  }

  /** The same, while Unison hasn't told where the video is to be: only the engine knows whether it is about to. */
  get early(): boolean {
    return this.applies && !this.wanted && this.fresh
  }

  private get fresh(): boolean {
    return Date.now() < this.until && untouched()
  }

  /** The video is to be put back where it was wanted, also if the player's time ran out since it moved it. */
  get putsBack(): boolean {
    return this.moved && !!this.wanted?.paused && (this.active || untouched())
  }

  onCommand(cmd: ApplyCommand): void {
    if (this.wanted) {
      redirect(this.wanted, cmd)
    }
    else if (cmd.time !== undefined && cmd.paused !== undefined) {
      const { time, at, paused, rate = this.video.playbackRate } = cmd
      this.wanted = { time, at, paused, rate }
    }
  }

  /** The element has loaded a video. */
  onLoaded(): void {
    this.until = Date.now() + UNTOUCHED_MS
    this.loading &&= !!this.wanted
  }

  /** The user does something in the page. */
  end(): void {
    this.loading = false
    this.until = 0
  }
}
