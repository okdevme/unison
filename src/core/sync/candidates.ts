import type { Candidate } from '@/core/types'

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

export function sortCandidates<T extends Candidate>(candidates: T[]): T[] {
  return candidates.filter(isRelevant).sort((a, b) => score(b) - score(a))
}
