import type { FrameSchedule } from '@/core/timing/pacing'
import { expect, it, vi } from 'vitest'
import { Painter } from '@/player/pictures/worker/painter'

/** A painter whose pictures (every `period` ms) are due when they say, and a screen that refreshes when told (ms). */
function setup(spare: boolean, period: number | null = null, refresh = 6) {
  const shown: number[] = []
  const closed: number[] = []
  let waiting: ((now: number) => void) | null = null
  const frames = {
    period: refresh,
    request: (callback: (now: number) => void) => {
      waiting = callback
      return 1
    },
    cancel: vi.fn(),
  }
  const schedule = {
    period,
    due: (_: number, due: number) => due,
  } as unknown as FrameSchedule
  const painter = new Painter<{ at: number, close: () => void }>(({ at }) => shown.push(at), () => false, schedule, frames, () => spare)
  return {
    shown,
    closed,
    push: (at: number) => painter.push({
      at,
      close: () => closed.push(at),
    }, at),
    refresh: (now: number) => {
      const callback = waiting
      waiting = null
      callback?.(now)
    },
  }
}

it('shows the latest picture due and drops those before it', () => {
  const { shown, closed, push, refresh } = setup(false)
  for (const at of [10, 20, 30, 40])
    push(at)
  refresh(35)
  expect(shown).toEqual([30])
  expect(closed).toEqual([10, 20])
  refresh(41)
  expect(shown).toEqual([30, 40])
})

it('shows a late picture before the next one where there are refreshes to spare', () => {
  const { shown, closed, push, refresh } = setup(true)
  for (const at of [10, 20, 30, 40])
    push(at)
  refresh(35)
  expect(shown).toEqual([20])
  // Only the one before the latest: the others are too late.
  expect(closed).toEqual([10])
  refresh(38)
  refresh(41)
  expect(shown).toEqual([20, 30, 40])
})

/** Shows a video of 60 fps at `hz` for a minute, with animation frames told up to 0.2 ms early or late: refreshes each picture was up for. */
function minute(hz: number, fps = 60): number[] {
  const { shown, push, refresh } = setup(false, 1000 / fps, 1000 / hz)
  const at: number[] = []
  let next = 0
  for (let i = 0; i < 60 * hz; i++) {
    const now = i * 1000 / hz
    for (; next * 1000 / fps < now + 5; next++)
      push(next * 1000 / fps)
    const before = shown.length
    refresh(now + 0.2 * Math.sin(i * 2.4))
    if (shown.length > before)
      at.push(i)
  }
  return at.slice(1).map((refresh, i) => refresh - at[i]!)
}

it.each([
  [59.95, 1, 0],
  [60.05, 1, 3],
  [60, 1, 0],
  [119.88, 2, 7],
  [120, 2, 0],
  [120.12, 2, 7],
])('keeps a video in step with a screen of %f Hz', (hz, refreshes, odd) => {
  const up = minute(hz)
  expect(up.length).toBeGreaterThan(3594)
  // They drift by a refresh every 20 s or 8 s: one picture is up longer or shorter then, and none in between.
  expect(up.filter(n => n !== refreshes).length).toBeLessThanOrEqual(odd + 1)
})

it('shows the pictures of other videos in the first refresh from when they are due', () => {
  const up = minute(75)
  expect(up.filter(n => n === 2)).toHaveLength(Math.round(up.length / 4))
  expect(Math.max(...up)).toBe(2)
})
