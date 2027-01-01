import { deepQueryAll } from '@/content/page/shadow'
import { playerRoot } from './interruptions'

/** Looked for again after this while none was found, ms. */
const RETRY_MS = 2000
/** A found length is kept this long before it is looked for again (the page may play something else by then), ms. */
const KEEP_MS = 10_000
const OTHER = /volume|sound|speed|rate|bright|zoom/i
/** Sliders telling a share of the length rather than seconds. */
const SHARES = new Set([100, 1000, 10_000])
/** At the end of its timeline by this, a stream is taken for a live one, s. */
const LIVE_EDGE = 10

interface Found {
  at: number
  /** What the element played then. */
  source: string
  duration: number | null
  /** The timeline grows as time goes by: a live stream's, which has no length. */
  live?: boolean
}

const found = new WeakMap<HTMLVideoElement, Found>()

function sliderValues(el: Element): { now: number, max: number } | null {
  if (el instanceof HTMLInputElement) {
    return {
      now: Number(el.value),
      max: Number(el.max),
    }
  }
  const now = Number(el.getAttribute('aria-valuenow'))
  const max = Number(el.getAttribute('aria-valuemax'))
  return el.hasAttribute('aria-valuemax')
    ? { now, max }
    : null
}

/** The length a slider tells if it is the timeline of a video at `time`. */
export function lengthFrom({ now, max }: { now: number, max: number }, name: string, time: number): number | null {
  if (!Number.isFinite(max) || max <= 1 || SHARES.has(max) || !Number.isFinite(now) || now > max || OTHER.test(name))
    return null
  return Math.abs(now - time) <= Math.max(5, time * 0.02) && max - time > LIVE_EDGE
    ? max
    : null
}

/** Whether a timeline of `before` seconds has grown to `after` in `elapsed` seconds as a live stream's does. */
export function grows(before: number, after: number, elapsed: number): boolean {
  const grown = after - before
  // By whole segments, and the length of a recorded one may still be corrected a little.
  return grown > elapsed / 2 && grown <= elapsed + 15
}

/**
 * The content's length as the page's own timeline (a slider in its player) tells it, for elements playing streams made
 * to look live, with an endless duration (Hulu). The timeline is the slider whose position is the video's, `time`.
 * Null if there is none, and for streams that are live.
 */
export function timelineDuration(video: HTMLVideoElement, time: number): number | null {
  const now = Date.now()
  const source = video.currentSrc
  let known = found.get(video)
  if (known?.source !== source)
    known = undefined
  if (known && now - known.at < (known.duration === null
    ? RETRY_MS
    : KEEP_MS)) {
    return known.duration
  }
  let duration: number | null = null
  if (video.isConnected && !known?.live) {
    for (const el of deepQueryAll(playerRoot(video), '[role="slider"], input[type="range"]')) {
      const values = sliderValues(el)
      const name = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('class') ?? ''} ${el.id}`
      duration = values && lengthFrom(values, name, time)
      if (duration !== null)
        break
    }
  }
  if (known?.live || (known?.duration != null && duration !== null && grows(known.duration, duration, (now - known.at) / 1000))) {
    found.set(video, {
      at: now,
      source,
      duration: null,
      live: true,
    })
    return null
  }
  // Keep what was found while the timeline is away (players hide their controls).
  if (duration === null && known?.duration != null && video.isConnected)
    duration = known.duration
  found.set(video, { at: now, source, duration })
  return duration
}
