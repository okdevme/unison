import { SLACK } from './retainer'

/** The copy of a video is put right once it is this far (ms) from the video, and further than that can be told. */
export const MAX_OFF = 15
/** It gets there within about this time, unless it would have to play faster or slower than that. */
const FIX_MS = 1000
const MIN_CHANGE = 0.005
const MAX_CHANGE = 0.5
/** Further away (ms), a copy isn't shown yet, and is sought: this far, it takes two seconds at another speed. */
export const MAX_FIX = 1000

/** What brings a copy back to its video: `rate` times the video's for `ms`, or a seek. */
export type Correction = { rate: number, ms: number } | 'seek'

/** How to get a copy that is `off` ms late (early if negative) back in step; null: it is, within `tolerance`. */
export function correction(off: number, tolerance = MAX_OFF): Correction | null {
  const far = Math.abs(off)
  if (far <= tolerance)
    return null
  if (far > MAX_FIX)
    return 'seek'
  const change = Math.min(MAX_CHANGE, Math.max(MIN_CHANGE, far / FIX_MS))
  return {
    rate: 1 + Math.sign(off) * change,
    ms: far / change,
  }
}

/**
 * How late (ms) a video is, by how late its pictures were on a screen that changes every `refresh` ms: each is shown at
 * the first change from when it is due, some of a film's up to 40 ms later, as Firefox shows them when it moves the video's
 * time on. The second soonest counts, in case one was told wrong. The pictures' own moments could be up to `within` ms
 * sooner or later than that: at 60 and 120 Hz, a video of 60 fps has all its pictures wait equally long for the screen.
 */
export function lateness(offs: readonly number[], refresh: number): { late: number, within: number } {
  const sorted = [...offs].sort((a, b) => a - b)
  const soonest = sorted[Math.min(1, sorted.length - 1)]!
  const latest = Math.max(...sorted.filter(off => off < soonest + refresh))
  return {
    late: (soonest + latest - refresh) / 2,
    within: (soonest + refresh - latest) / 2,
  }
}

/** A picture as `requestVideoFrameCallback` tells it: its time (ms) at the speed the video plays at, and how many came up to it. */
export interface Look {
  time: number
  count: number
}

/** Frame rates of videos whose pictures are brought into a beat, films keep their own moments. */
const RATES = [
  48 / 1.001,
  48,
  50,
  60 / 1.001,
  60,
  120 / 1.001,
  120,
]
/** Pictures looked at further apart (ms) than this tell 59.94 from 60 a second, although some files round their times. */
const MIN_SPAN = 2500

/** How long (ms) a picture is due, by two that were looked at: 0 if that isn't known yet, null if they have no beat. */
export function periodOf(first: Look, last: Look): number | null {
  const span = last.time - first.time
  if (span < MIN_SPAN)
    return 0
  const rate = RATES.find(rate => Math.abs((last.count - first.count) * 1000 / span / rate - 1) < 0.0004)
  return rate
    ? 1000 / rate
    : null
}

/** Pictures are due at `at` (ms), and every `period` before and after. */
export interface Beat {
  at: number
  period: number
}

/** This close (ms) to where they should be, pictures are left alone: it can't be told better at 75 Hz. */
export const IN_BEAT = 3

/**
 * How late (ms) a video that is `off` ms late should be instead for its pictures (`own`) to come half a picture after those
 * of `other`: at most by half a picture, or by as much as is left alone otherwise.
 */
export function lateInBeat(off: number, own: Beat, other: Beat): number {
  const { period } = own
  const far = other.at + period / 2 - own.at
  const late = off + far - Math.round(far / period) * period
  return Math.abs(late) <= MAX_OFF
    ? late
    : late - Math.round(late / period) * period
}

/** Whether what is buffered (`TimeRanges`) goes on from `from` (or the first picture right after it) to `to`, in seconds. */
export function covers(buffered: TimeRanges, from: number, to: number): boolean {
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= from + SLACK && buffered.end(i) >= to)
      return true
  }
  return false
}
