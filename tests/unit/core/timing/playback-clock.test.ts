import { expect, it } from 'vitest'
import { PlaybackClock } from '@/core/timing/playback-clock'

/** What Firefox tells of a video that is at `time` (s): moved on every 40 ms. */
function stepped(time: number, phase = 0): number {
  return Math.floor((time - phase) / 0.04) * 0.04 + phase
}

it('evens out times that move on in steps', () => {
  const clock = new PlaybackClock()
  for (let ms = 0; ms < 20_000; ms += 257) {
    const time = 10 + ms / 1000
    const told = clock.read(stepped(time), ms, 1)
    expect(told).toBeLessThanOrEqual(time + 1e-9)
    if (ms > 2500)
      expect(time - told).toBeLessThan(0.01)
  }
})

it('leaves exact times as they are', () => {
  const clock = new PlaybackClock()
  for (let ms = 0; ms < 5000; ms += 250)
    expect(clock.read(3 + ms / 1000 * 1.5, ms, 1.5)).toBeCloseTo(3 + ms / 1000 * 1.5, 6)
})

it('keeps what it knows when the playback rate changes', () => {
  const clock = new PlaybackClock()
  let time = 10
  for (let ms = 0; ms < 6000; ms += 250) {
    const rate = ms <= 3000
      ? 1
      : 1.05
    const told = clock.read(stepped(time), ms, rate)
    if (ms > 2500)
      expect(Math.abs(time - told)).toBeLessThan(0.015)
    time += 0.25 * (ms < 3000
      ? 1
      : 1.05)
  }
})

it('starts over after a jump, a stall and a reset', () => {
  const clock = new PlaybackClock()
  clock.read(10, 0, 1)
  expect(clock.read(10.25, 250, 1)).toBeCloseTo(10.25)
  expect(clock.read(50, 500, 1)).toBeCloseTo(50)
  expect(clock.read(20, 750, 1)).toBeCloseTo(20)
  // Stood still for a quarter of a second.
  expect(clock.read(20, 1000, 1)).toBeCloseTo(20)
  clock.reset()
  expect(clock.read(19.97, 1010, 1)).toBeCloseTo(19.97)
})
