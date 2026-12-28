import { beforeEach, describe, expect, it } from 'vitest'
import { Beats } from '@/core/timing/beat'

let beats: Beats

beforeEach(() => {
  beats = new Beats()
})

/** When the frames of picture `id` are shown, due every `period` ms from `from` on. */
function play(id: number, period: number, from: number, count = 60): number[] {
  return Array.from({ length: count }, (_, i) => {
    const due = from + i * period
    return due + beats.shift(id, due, period, due)
  })
}

/** How far `at` is from the closest of the beats every `period` ms from `from` on. */
const off = (at: number, from: number, period: number) => Math.abs((at - from) / period - Math.round((at - from) / period)) * period

describe('shift', () => {
  it.each([0, 2, 7, 11, 16])('has two pictures of the same rate change together, %i ms apart', (apart) => {
    const period = 1000 / 60
    for (let i = 0; i < 60; i++) {
      const due = i * period
      expect(beats.shift(1, due, period, due)).toBeCloseTo(0)
      const moved = beats.shift(2, due + apart, period, due + apart)
      expect(off(due + apart + moved, 0, period)).toBeLessThan(0.001)
      expect(moved).toBeGreaterThanOrEqual(-6)
      expect(moved).toBeLessThan(period)
    }
  })

  it('moves a picture of half the rate onto the beat of the faster one, whichever came first', () => {
    play(1, 1000 / 30, 5)
    play(2, 1000 / 60, 0)
    for (const at of play(1, 1000 / 30, 1005, 12))
      expect(off(at, 0, 1000 / 60)).toBeLessThan(0.001)
  })

  it('leaves pictures alone whose rates don’t fit, and slow ones', () => {
    play(1, 1000 / 60, 0)
    expect(beats.shift(2, 1007, 1000 / 24, 1007)).toBe(0)
    beats.drop(1)
    play(3, 1000 / 24, 1000)
    expect(beats.shift(2, 2607, 1000 / 24, 2607)).toBe(0)
  })

  it('keeps a picture that goes on alone from jumping back and forth, and forgets the paused one', () => {
    const period = 1000 / 60
    play(1, period, 0)
    // Near the turn from late to early, the side taken last is kept.
    const near = play(2, period, 1000 + 4.2, 1)[0]! - 1004.2
    expect(play(2, period, 1016.67 + 3.8, 1)[0]! - 1020.47).toBeCloseTo(near + 0.4, 1)
    expect(beats.shift(2, 2000, period, 2000)).toBeCloseTo(0)
  })
})

describe('shift of pictures whose tabs tell when they came up', () => {
  const period = 1000 / 60
  const tick = 1000 / 165

  beforeEach(() => {
    beats.tick = tick
  })

  /** When pictures due `lag` ms after they came up are shown, those of a second video coming up `apart` ms later. */
  function place(apart: number, lag = 22, wobble = 0, frames = 120) {
    const shown: [number, number][] = []
    for (let i = 0; i < frames; i++) {
      const up = i * period
      const error = i % 2 === 0
        ? wobble
        : -wobble
      const first = up + lag + beats.shift(1, up + lag, period, up + 5, up + error)
      const second = up + apart + lag + beats.shift(2, up + apart + lag, period, up + apart + 5, up + apart + error)
      shown.push([
        first - up,
        second - up,
      ])
    }
    return shown
  }

  it.each([0, 3, 5, 12, 14])('keeps most pages from being drawn while a picture is handed over, %i ms apart', (apart) => {
    const [first, second] = place(apart).at(-1)!
    expect(off(first - second, 0, period)).toBeLessThan(0.001)
    const moments = Array.from({ length: 50 }, (_, i) => first + tick * (1 + i / 50))
    for (const up of [0, apart]) {
      const held = moments.map(at => (at - up) - Math.round((at - up) / period) * period).filter(at => at > -4 && at < -1)
      expect(held.length).toBeLessThan(10)
    }
  })

  it.each([
    [0, 0],
    [2, 0],
    [4, 1.5],
    [6, 0],
    [7.5, 2],
  ])('goes by the ticks where pictures always fall to the same place between two, %f ms in, told %f ms early', (at, early) => {
    const tick = 1000 / 120
    Object.assign(beats, { tick, tickAt: at, tickEarly: early })
    const [shown] = place(0).at(-1)!
    const together = at + Math.ceil((shown - at) / tick) * tick + early + tick
    const after = together - Math.round(together / period) * period
    expect(after < -4 || after > -0.5).toBe(true)
  })

  it.each([0, 4, 8.3, 11])('shows them no more than 10 ms earlier than due, nor later than the next, %i ms apart', (apart) => {
    for (const [first, second] of place(apart)) {
      expect(first - 22).toBeGreaterThanOrEqual(-12)
      expect(first - 22).toBeLessThan(period)
      expect(second - apart - 22).toBeGreaterThanOrEqual(-12)
      expect(second - apart - 22).toBeLessThan(period)
    }
  })

  it.each([
    [144, 14],
    [144, 22],
    [165, 14],
    [165, 22],
  ])('puts the pages of a single video together well before its next picture comes up, at %i Hz, due %i ms after they came up', (rate, lag) => {
    beats.tick = 1000 / rate
    let first = 0
    for (let i = 0; i < 1200; i++) {
      const up = i * period
      first = lag + beats.shift(1, up + lag, period, up + 5, up)
    }
    const after = Array.from({ length: 50 }, (_, i) => (first + beats.tick * (1 + i / 50)) % period)
    expect(Math.min(...after)).toBeGreaterThan(2.5)
    expect(Math.max(...after)).toBeLessThan(10.8)
  })

  it('stays where it is while the moments pictures come up at wobble', () => {
    // Once it settled.
    const shown = place(8.3, 22, 1, 600).slice(150).map(([first]) => first)
    expect(Math.max(...shown) - Math.min(...shown)).toBeLessThan(0.5)
  })
})

describe('videos whose pictures come up at other moments after a while', () => {
  const period = 1000 / 60
  const tick = 1000 / 165

  /** Shows two videos for 40 s, the second one's pictures coming up `apart(s)` ms after the first one's. */
  function run(apart: (seconds: number) => number) {
    beats.tick = tick
    return Array.from({ length: 40 * 60 }, (_, i) => {
      const up = i * period
      const second = up + apart(i / 60)
      const first = up + 22 + beats.shift(1, up + 22, period, up + 5, up)
      return {
        up,
        first,
        second,
        moved: beats.shift(2, second + 22, period, second + 5, second),
      }
    })
  }

  /** Share of the pages put together around when a picture of either video is handed over, 2 ms before it is noticed. */
  function held({ up, first, second }: ReturnType<typeof run>[number]): number {
    const after = (at: number, from: number) => (at - from) - Math.round((at - from) / period) * period
    const moments = Array.from({ length: 60 }, (_, i) => first + tick * (1 + i / 60))
    return moments.filter(at => [up, second].some(from => after(at, from) > -4 && after(at, from) < -1)).length / moments.length
  }

  it.each([-6, -4, 4, 6])('finds them a better moment within seconds, %i ms later', (later) => {
    const shown = run(s => 7 + (s < 20
      ? 0
      : later * Math.min(1, (s - 20) / 3)))
    beats = new Beats()
    // As good as for videos that came up like that from the start.
    const fresh = run(() => 7 + later).at(-1)!
    expect(held(shown.at(-1)!)).toBeLessThanOrEqual(held(fresh) + 0.2)
  })

  it('keeps clear of them while the moments pictures come up at wander from when they are due', () => {
    beats.tick = tick
    const shown = Array.from({ length: 40 * 60 }, (_, i) => {
      const at = i * period
      const up = at + 2 * Math.sin(i / 60)
      const first = at + 22 + beats.shift(1, at + 22, period, at + 5, up)
      beats.shift(2, at + 28, period, at + 11, up + 6)
      return held({
        up,
        first,
        second: up + 6,
        moved: 0,
      })
    }).slice(60 * 5)
    expect(shown.reduce((sum, share) => sum + share, 0) / shown.length).toBeLessThan(0.05)
  })

  it.each([0, 3, 7, 11, 15])('moves both together, %i ms apart at first', (apart) => {
    for (const later of [-4, 4]) {
      beats = new Beats()
      const together = run(s => apart + later * Math.min(1, Math.max(0, (s - 20) / 3))).slice(60 * 5).map(({ first, second, moved }) => first - second - 22 - moved)
      expect(Math.max(...together) - Math.min(...together)).toBeLessThan(0.1)
    }
  })

  it.each([0, 3, 7, 11, 15])('doesn’t slip by a picture when that is little, %i ms apart at first', (apart) => {
    for (const later of [-2.5, 2.5]) {
      beats = new Beats()
      const shown = run(s => apart + later * Math.min(1, Math.max(0, (s - 20) / 3))).slice(60 * 5)
      const moved = shown.map(({ moved }) => moved)
      expect(Math.max(...moved.slice(1).map((by, i) => Math.abs(by - moved[i]!)))).toBeLessThan(12)
    }
  })
})

describe('a long run', () => {
  const period = 1000 / 60

  /**
   * Steps from picture to picture that are much more or less than a period (by how many ms), in five minutes of two
   * videos `apart` ms apart. As in a player, the period is known to 0.01 ms or so, off to one side for seconds, and
   * pictures come up unevenly.
   */
  function steps(apart: number, known: boolean) {
    beats.tick = known
      ? 1000 / 165
      : Infinity
    const last = [NaN, NaN]
    const jumps: number[] = []
    for (let i = 0; i < 60 * 60 * 5; i++) {
      for (const id of [0, 1]) {
        const up = i * period + id * apart
        const now = up + 5
        const wobble = Math.sin(i * 0.13 + id) + 0.8 * Math.sin(i / 700 + id * 2)
        const estimate = period + 0.02 * Math.sin(i / 90 + id * 3) + 0.004 * Math.sin(i / 1700)
        const due = up + 22 + wobble
        const shown = due + beats.shift(id, due, estimate, now, known
          ? up + wobble
          : null)
        const by = Math.abs(shown - last[id]! - period)
        if (now > 3000 && by > 4)
          jumps.push(by)
        last[id] = shown
      }
    }
    return jumps
  }

  const cases = Array.from({ length: 17 }, (_, apart) => apart)

  it.each(cases)('never slips by a picture, %i ms apart', (apart) => {
    expect(steps(apart, false)).toEqual([])
  })

  it.each(cases)('never does with pictures whose tabs tell when they came up, %i ms apart', (apart) => {
    const jumps = steps(apart, true)
    expect(Math.max(0, ...jumps)).toBeLessThan(12)
    // Where two moments are about equally good, the better one changes as the videos drift against each other (by 1.5 ms
    // and back in 73 s here). Both videos move at once, and by half a picture at most.
    expect(jumps.length).toBeLessThanOrEqual(2 * 2 * 300 / 73)
  })
})

describe('pictures their tabs hold back', () => {
  const period = 1000 / 60

  /**
   * Shows two videos for 60 s. After 4 s, their pictures come up by `earlier` ms earlier than before (each), for good.
   * How far they are shown from when they would be alone, 5 s and later after that, and the largest step between two.
   */
  function run(earlier: [number, number]) {
    const moved: [number[], number[]] = [[], []]
    let step = 0
    for (let i = 0; i < 60 * 60; i++) {
      for (const id of [0, 1] as const) {
        const late = 30 - (i < 60 * 4
          ? 0
          : earlier[id])
        const wobble = 0.8 * Math.sin(i * 0.13 + id) + 0.5 * Math.sin(i / 40 + id * 2)
        const due = i * period + late + 32 + wobble
        const by = beats.shift(id, due, period, i * period + late, null, late)
        const last = moved[id].at(-1)
        if (last !== undefined && i !== 60 * 4)
          step = Math.max(step, Math.abs(by - last))
        moved[id].push(by)
      }
    }
    return {
      step,
      moved: moved.map(all => all.slice(60 * 9)) as typeof moved,
    }
  }

  it.each([
    [22, -11],
    [28, -8],
    [18, -11.5],
  ])('get away from where one of them turns, %f and %f ms off', (...earlier) => {
    const { step, moved: [first, second] } = run(earlier as [number, number])
    expect(step).toBeLessThan(4)
    // 3 ms from there, give or take the wobble.
    expect(Math.min(...second)).toBeGreaterThan(-12 + 3 - 2.8)
    expect(second.at(-1)!).toBeGreaterThan(-12 + 1.5)
    expect(Math.max(...first)).toBeLessThan(29)
  })

  it('go back to when they would be shown alone', () => {
    const { step, moved } = run([9, 6])
    expect(step).toBeLessThan(4)
    expect(Math.abs(moved[0].at(-1)!)).toBeLessThan(1.5)
  })
})

it('knows whether there are refreshes to spare for a late picture', () => {
  beats.shift(1, 0, 1000 / 60, 0)
  expect(beats.spare(0)).toBe(false)
  beats.tick = 1000 / 60
  expect(beats.spare(0)).toBe(false)
  beats.tick = 1000 / 165
  expect(beats.spare(0)).toBe(true)
})

it('knows whether a fast video leaves refreshes without a change', () => {
  beats.shift(1, 0, 1000 / 24, 0)
  beats.tick = 1000 / 120
  expect(beats.leavesRefreshes(0)).toBe(false)
  beats.shift(2, 0, 1000 / 60, 0)
  expect(beats.leavesRefreshes(0)).toBe(true)
  expect(beats.leavesPulseRefreshes(0)).toBe(true)
  expect(beats.leavesLongRefreshes(0)).toBe(false)
  beats.tick = 1000 / 144
  expect(beats.leavesPulseRefreshes(0)).toBe(true)
  beats.tick = 1000 / 165
  expect(beats.leavesRefreshes(0)).toBe(true)
  expect(beats.leavesPulseRefreshes(0)).toBe(false)
  beats.tick = 1000 / 60
  expect(beats.leavesRefreshes(0)).toBe(false)
  expect(beats.leavesLongRefreshes(0)).toBe(false)
  beats.tick = 1000 / 75
  expect(beats.leavesRefreshes(0)).toBe(true)
  expect(beats.leavesLongRefreshes(0)).toBe(true)
  expect(beats.leavesRefreshes(10_000)).toBe(false)
})
