import type { Candidate, VideoPlace } from '@/core/types'

/** Videos smaller than this are previews, thumbnails or tracking pixels. */
const MIN_AREA = 160 * 90

/** Content shorter than the expected one but longer than this is another video rather than an ad, s. */
export const AD_MAX_DURATION = 180

export function isRelevant(c: Candidate): boolean {
  return c.width * c.height >= MIN_AREA || (c.visible && c.readyState >= 1 && c.duration !== 0)
}

export function score(c: Candidate): number {
  let s = c.width * c.height
  if (!c.visible)
    s *= 0.1
  if (!c.paused)
    s *= 2
  if (c.duration > 60 || c.duration === -1)
    s *= 1.5
  if (c.readyState >= 1)
    s *= 1.2
  return s
}

/** Whether a candidate can be the same video as one with `expected` duration (0 = unknown, -1 = live). */
export function matchesDuration(candidateDuration: number, expected: number): boolean {
  if (expected === 0)
    return true
  if (expected === -1)
    return candidateDuration === -1
  if (candidateDuration <= 0)
    return false
  return Math.abs(candidateDuration - expected) <= Math.max(3, expected * 0.02)
}

/** How much a video found at `index` of its frame looks like the one remembered at `place`. */
export function likeness(c: Candidate, index: number, place: VideoPlace | undefined): number {
  if (!place)
    return 0
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, b * 0.05)
  let s = 0
  if (place.source && c.source === place.source)
    s += 4
  if (index === place.index)
    s += 2
  if (near(c.width, place.width) && near(c.height, place.height))
    s += 1
  return s
}

/** The videos to offer, best first. Ads played over the page's video are left out: they are gone in a moment. */
export function sortCandidates<T extends Candidate>(candidates: T[]): T[] {
  return candidates.filter(c => isRelevant(c) && !c.ad).sort((a, b) => score(b) - score(a))
}
