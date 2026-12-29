import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SteadyFrames } from '@/player/pictures/worker/steady-frames'

const TICK = 1000 / 165

/** How late (ms) the browser tells of tick `n`. */
let late: (n: number) => number
/** When tick `n` is, as the browser tells it. */
let time: (n: number) => number

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'performance'],
  })
  late = () => 0
  time = n => n * TICK
  let told = 0
  // The first tick from when it is asked for that wasn't told yet. Timers here count whole milliseconds.
  vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => {
    let n = told + 1
    while (time(n) + late(n) < performance.now())
      n++
    return setTimeout(() => {
      told = n
      callback(time(n))
    }, Math.ceil(time(n) + late(n) - performance.now()))
  })
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The ticks run in `ms`, and when, asking for each next one. */
function run(frames: SteadyFrames, ms: number) {
  const ran: { now: number, at: number }[] = []
  const tick = (now: number) => {
    ran.push({
      now,
      at: performance.now(),
    })
    frames.request(tick)
  }
  frames.request(tick)
  vi.advanceTimersByTime(ms)
  return ran
}

it('runs animation frames as they come from the start', () => {
  const ran = run(new SteadyFrames(), 100)
  expect(ran.length).toBeGreaterThanOrEqual(15)
  for (const { now, at } of ran)
    expect(at - now).toBeLessThanOrEqual(1)
})

it('runs each tick once and on time, also those the browser tells of late', () => {
  late = n => n > 60 && n % 5 === 0
    ? 4.5
    : 0
  const ran = run(new SteadyFrames(), 2000)
  const ticks = ran.map(({ now }) => Math.round(now / TICK))
  for (const [i, tick] of ticks.slice(1).entries())
    expect(tick).toBe(ticks[i]! + 1)
  for (const { now, at } of ran) {
    expect(at - now).toBeLessThan(4)
    expect(Math.abs(now / TICK - Math.round(now / TICK))).toBeLessThan(0.05)
  }
})

it('keeps to the ticks when the browser tells a wrong time for one', () => {
  time = n => n === 100
    ? n * TICK + 3.5
    : n * TICK
  const frames = new SteadyFrames()
  const ran = run(frames, 1500)
  expect(frames.period).toBeCloseTo(TICK, 2)
  const ticks = ran.slice(40).map(({ now }) => now / TICK)
  for (const [i, tick] of ticks.entries())
    expect(Math.abs(tick - ticks[0]! - i)).toBeLessThan(0.05)
})

it('keeps to the ticks when the browser tells them in turns early and late', () => {
  time = n => n * TICK + (n % 2
    ? 0.58
    : 0)
  const frames = new SteadyFrames()
  const ran = run(frames, 1500)
  expect(frames.period).toBeCloseTo(TICK, 2)
  const ticks = ran.slice(40).map(({ now }) => now / TICK)
  for (const [i, tick] of ticks.entries())
    expect(Math.abs(tick - ticks[0]! - i)).toBeLessThan(0.11)
})

it('follows the browser when its clock slips', () => {
  // Told late enough for the timer to come first.
  late = n => n > 60
    ? 1.5
    : 0
  time = n => n >= 100
    ? n * TICK + 2
    : n * TICK
  const frames = new SteadyFrames()
  const ran = run(frames, 1500)
  expect(frames.period).toBeCloseTo(TICK, 2)
  const after = ran.filter(({ now }) => now > 106 * TICK)
  expect(after.length).toBeGreaterThan(100)
  for (const { now } of after) {
    const tick = (now - 2) / TICK
    expect(Math.abs(tick - Math.round(tick))).toBeLessThan(0.05)
  }
})

it.each([
  [75, 74.9],
  [144, 143.8],
])('runs no tick before it is there when the browser tells it early, at %i Hz', (named, rate) => {
  // As Firefox does: it counts by the rate Windows names, corrects that once it is 2 ms off, and tells most ticks late.
  const real = 1000 / rate
  const early = (n: number) => (n * (real - 1000 / named)) % 2
  time = n => n * real - early(n)
  late = n => early(n) + [0.2, 1.7, 0.9, 5, 3][n % 5]!
  const ran = run(new SteadyFrames(), 5000).slice(60)
  expect(ran.length).toBeGreaterThan(300)
  const after = ran.map(({ at }) => at - Math.round((at - 2) / real) * real)
  expect(Math.min(...after)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...after)).toBeLessThan(4)
})

it('runs all waiting callbacks of a tick with the same time, but none canceled', () => {
  const frames = new SteadyFrames()
  const [a, b, c] = [
    vi.fn(),
    vi.fn(),
    vi.fn(),
  ]
  frames.request(a)
  frames.request(b)
  frames.cancel(frames.request(c))
  vi.advanceTimersByTime(20)
  expect(a).toHaveBeenCalledTimes(1)
  expect(b.mock.calls).toEqual(a.mock.calls)
  expect(c).not.toHaveBeenCalled()
  frames.cancel(frames.request(c))
  vi.advanceTimersByTime(100)
  expect(c).not.toHaveBeenCalled()
})
