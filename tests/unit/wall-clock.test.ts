import { describe, expect, it } from 'vitest'
import { WallClock } from '@/core/timing/wall-clock'

/** The clock of a process that started at `origin`, after sampling 60 times a second for `seconds`, from clocks of whole ms. */
function run(origin: number, seconds: number, phase: number): WallClock {
  const clock = new WallClock()
  for (let i = 0; i < seconds * 60; i++) {
    // Frames don't come quite evenly.
    const at = 1_800_000_000_000 + phase + i * 1000 / 60 + (i * 0.37) % 1
    clock.sample(Math.floor(at - origin), Math.floor(at))
  }
  return clock
}

describe('wallClock', () => {
  it('has two processes agree within a tenth of a millisecond', () => {
    const tab = run(1_799_999_000_000.3, 5, 0.2)
    const player = run(1_799_999_990_000.9, 5, 7.7)
    // The same moment on the clocks of both.
    const at = 1_800_000_010_000
    expect(tab.of(at - 1_799_999_000_000.3) - player.of(at - 1_799_999_990_000.9)).toBeCloseTo(0, 1)
    expect(Math.abs(player.local(tab.of(at - 1_799_999_000_000.3)) - (at - 1_799_999_990_000.9))).toBeLessThan(0.1)
  })

  it('follows the system’s clock when it is set', () => {
    const clock = run(1_799_999_000_000, 5, 0)
    for (let i = 0; i < 3600; i++)
      clock.sample(i * 1000 / 60, 1_799_999_000_050 + i * 1000 / 60)
    expect(clock.of(0) - 1_799_999_000_050).toBeCloseTo(0, 0)
  })
})
