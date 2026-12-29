import { describe, expect, it } from 'vitest'
import { PlaygraphClock } from '@/core/page/playgraph'

/** Readings of a player whose content lags its playgraph by `shift` (ads played so far), read `staleBy` s ago. */
function reading(element: number, shift: number, opts: { staleBy?: number, now?: number, paused?: boolean } = {}) {
  const playgraph = element - (opts.staleBy ?? 0)
  return {
    now: opts.now ?? 0,
    playgraph,
    segment: playgraph - shift,
    element,
    paused: opts.paused ?? false,
  }
}

describe('playgraphClock', () => {
  it('takes the content position from the element, less the ads before it', () => {
    const clock = new PlaygraphClock()
    expect(clock.read(reading(1166.6, 32.04, { staleBy: 0.04 }))).toEqual({ time: 1134.56, seeking: false })
  })

  it('stays exact while the player\'s clock is stale (hidden tab)', () => {
    const clock = new PlaygraphClock()
    clock.read(reading(100, 44))
    // The player last updated its times 20 s ago: its position is far behind the element, but no seek.
    const { time, seeking } = clock.read({
      now: 20_000,
      playgraph: 100,
      segment: 56,
      element: 120,
      paused: false,
    })
    expect(time).toBeCloseTo(76)
    expect(seeking).toBe(false)
    // Then it catches up all at once: no seek either.
    const after = clock.read({
      now: 21_000,
      playgraph: 120.9,
      segment: 76.9,
      element: 121,
      paused: false,
    })
    expect(after.time).toBeCloseTo(77)
    expect(after.seeking).toBe(false)
  })

  it('reports a seek through the player where it goes until the element gets there', () => {
    const clock = new PlaygraphClock()
    clock.read(reading(600, 0))
    clock.seek(1500, 1000)
    // The player is at the target at once, the element not yet.
    expect(clock.read({
      now: 1100,
      playgraph: 1500,
      segment: 1500,
      element: 600,
      paused: false,
    }))
      .toEqual({ time: 1500, seeking: true })
    clock.seeked()
    expect(clock.read({
      now: 1600,
      playgraph: 1500.4,
      segment: 1500.4,
      element: 1500.5,
      paused: false,
    }).time)
      .toBeCloseTo(1500.5)
  })

  it('does not wait for a paused element the player only moves once it plays', () => {
    const clock = new PlaygraphClock()
    clock.read(reading(1773.8, 0, { paused: true }))
    clock.seek(1783.7, 0)
    expect(clock.read({
      now: 500,
      playgraph: 1783.7,
      segment: 1783.7,
      element: 1773.8,
      paused: true,
    }).seeking).toBe(true)
    expect(clock.read({
      now: 3000,
      playgraph: 1783.7,
      segment: 1783.7,
      element: 1773.8,
      paused: true,
    }))
      .toEqual({ time: 1783.7, seeking: false })
  })

  it('takes a jump of the player\'s own position for its seek', () => {
    const clock = new PlaygraphClock()
    clock.read(reading(2260.9, 14, { now: 0 }))
    // Its controls moved it to 900: the element follows half a second later.
    expect(clock.read({
      now: 20,
      playgraph: 900,
      segment: 900,
      element: 2260.92,
      paused: false,
    }))
      .toEqual({ time: 900, seeking: true })
    expect(clock.read({
      now: 600,
      playgraph: 900,
      segment: 900,
      element: 900.1,
      paused: false,
    }))
      .toEqual({ time: 900.1, seeking: false })
  })

  it('follows a new shift after an ad, once the player\'s times are fresh', () => {
    const clock = new PlaygraphClock()
    clock.read(reading(1130, 0))
    // An ad of 30 s played: the content stopped while the playgraph went on.
    expect(clock.read(reading(1170, 30, { now: 40_000 })).time).toBeCloseTo(1140)
  })
})
