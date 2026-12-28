import { deepQueryAll } from '@/content/page/shadow'
import { playerRoot } from './interruptions'

/** Looked for again after this while none was found, ms. */
const RETRY_MS = 2000
/** A found length is kept this long before it is looked for again (the page may play something else by then), ms. */
const KEEP_MS = 10_000
const NAMED = /time|progress|seek|scrub|position/i
const OTHER = /volume|sound|speed|rate|bright|zoom/i

const found = new WeakMap<HTMLVideoElement, { at: number, duration: number | null }>()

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

/**
 * The content's length as the page's own timeline (a slider in its player) tells it, for elements that don't (streams
 * made to look live, with an endless duration: Hulu). The timeline is the slider whose position is the element's, or
 * that is named like one. Null if there is none.
 */
export function timelineDuration(video: HTMLVideoElement): number | null {
  const now = Date.now()
  const known = found.get(video)
  if (known && now - known.at < (known.duration === null
    ? RETRY_MS
    : KEEP_MS)) {
    return known.duration
  }
  let duration: number | null = null
  if (video.isConnected) {
    const time = video.currentTime
    for (const el of deepQueryAll(playerRoot(video), '[role="slider"], input[type="range"]')) {
      const values = sliderValues(el)
      if (!values || !Number.isFinite(values.max) || values.max <= 1 || !Number.isFinite(values.now))
        continue
      const name = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('class') ?? ''} ${el.id}`
      const atVideo = Math.abs(values.now - time) <= Math.max(5, time * 0.02)
      if (values.max >= values.now && !OTHER.test(name) && (atVideo || NAMED.test(name))) {
        duration = values.max
        break
      }
    }
  }
  // Keep what was found while the timeline is away (players hide their controls).
  if (duration === null && known?.duration != null && video.isConnected)
    duration = known.duration
  found.set(video, { at: now, duration })
  return duration
}
