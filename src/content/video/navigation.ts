import { inUnisonPlayer } from './interruptions'

/** An element that loaded another video this shortly before the address changed did so for the new address, ms. */
const BEFORE_MS = 2000
/** How long the page gets to replace its video after the address changed, ms. */
const AFTER_MS = 3000
/** How long an element may stay empty before it counts as left, ms: archive.org's may need to be played twice. */
const EMPTY_MS = 12_000

export interface NavigationHost {
  /** The page shows something else now, without its address telling another video. */
  left: () => void
  /** The address changed, the video is the same one. */
  stayed: () => void
  /** An ad hides the video: look later. */
  interrupted: () => boolean
}

/**
 * Tells whether a page that changed its address, without loading anew, still shows the bound video: some only complete
 * their address once the video plays (archive.org), others keep it playing in a corner while the user looks around.
 * Everywhere else, the address changes along with the video: its element goes away, is hidden or loads another one.
 * Loading the same file again is no other video: archive.org does, from another path, once it is played.
 */
export class Navigation {
  /** The element has a video. */
  private loaded: boolean
  /** It had one, and hasn't begun to load another yet. */
  private dropped = false
  /** What it loads or has loaded. */
  private file: string
  private replacedAt = -Infinity
  /** The page's address isn't the video's. */
  private away = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly host: NavigationHost,
    private readonly gone: (video: HTMLVideoElement) => boolean = isGone,
  ) {
    this.loaded = video.readyState >= 1
    this.file = fileOf(video.currentSrc)
  }

  /** The element loaded a video. */
  onLoaded(): void {
    this.loaded = true
  }

  /** The element let go of what it had loaded. */
  onDropped(): void {
    this.dropped ||= this.loaded
    this.loaded = false
  }

  /** The element begins to load a video. */
  onLoading(): void {
    const before = this.file
    this.file = fileOf(this.video.currentSrc)
    const replaced = this.dropped && this.file !== before
    this.dropped = false
    if (!replaced)
      return
    this.replacedAt = Date.now()
    if (this.away)
      this.leave()
  }

  /** The page's address changed: to another one (`away`), or back to the video's. */
  navigated(away: boolean): void {
    this.dispose()
    this.away = away
    if (!away)
      return
    if (Date.now() - this.replacedAt < BEFORE_MS)
      return this.leave()
    this.check(Date.now())
  }

  dispose(): void {
    if (this.timer !== null)
      clearTimeout(this.timer)
    this.timer = null
  }

  private check(since: number): void {
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.host.interrupted() || (this.dropped && Date.now() - since < EMPTY_MS))
        this.check(since)
      else if (this.dropped || this.gone(this.video))
        this.leave()
      else this.host.stayed()
    }, AFTER_MS)
  }

  private leave(): void {
    this.dispose()
    this.host.left()
  }
}

/** The file a video is loaded from, with its folder: hosts and the paths above differ between a site's servers. */
function fileOf(source: string): string {
  try {
    const { protocol, pathname } = new URL(source)
    return /^https?:$/.test(protocol)
      ? pathname.split('/').slice(-2).join('/')
      : source
  }
  catch {
    return source
  }
}

/** Hidden by the page, or scrolled out of it while another video plays (feeds). */
function isGone(video: HTMLVideoElement): boolean {
  if (inUnisonPlayer(video))
    return false
  const r = video.getBoundingClientRect()
  if (r.width < 2 || r.height < 2 || getComputedStyle(video).visibility === 'hidden')
    return true
  const outside = r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth
  return outside && Array.from(document.getElementsByTagName('video')).some(v => v !== video && !v.paused && !v.ended)
}
