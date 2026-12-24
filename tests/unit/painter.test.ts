import type { FrameSchedule } from '@/core/pacing'
import { expect, it, vi } from 'vitest'
import { Painter } from '@/player/painter'

/** A painter whose pictures are due when they say, and a screen that refreshes when told (ms). */
function setup(spare: boolean) {
  const shown: number[] = []
  const closed: number[] = []
  let waiting: ((now: number) => void) | null = null
  const frames = {
    period: 6,
    request: (callback: (now: number) => void) => {
      waiting = callback
      return 1
    },
    cancel: vi.fn(),
  }
  const schedule = {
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
