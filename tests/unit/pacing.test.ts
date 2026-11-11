import { describe, expect, it } from 'vitest'
import { FramePacer, FrameSchedule } from '@/core/pacing'
import recording from '../fixtures/arrivals-30fps.json'

/** 23.976 fps in microseconds. */
const FRAME = 1_000_000 / (24_000 / 1001)

/** Deterministic noise in [0, 1). */
function noise(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state / 2 ** 31
  }
}

function pace(inputs: number[]): number[] {
  const pacer = new FramePacer(1_000_000)
  return inputs.map(t => pacer.next(t))
}

const deltas = (values: number[]) => values.slice(1).map((v, i) => v - values[i]!)

/** Frames played evenly but stamped up to `jitter` µs late, starting at 10 s. */
function jittered(count: number, jitter: number, seed = 1): number[] {
  const random = noise(seed)
  return Array.from({ length: count }, (_, k) => 10_000_000 + k * FRAME + random() * jitter)
}

describe('framePacer', () => {
  it('passes timestamps through until it knows the frame duration', () => {
    const inputs = jittered(12, 12_000)
    expect(pace(inputs)).toEqual(inputs)
  })

  it('evens out jittered timestamps', () => {
    const inputs = jittered(480, 12_000)
    const outputs = pace(inputs)
    const settled = deltas(outputs).slice(60)
    const offBy = settled.map(d => Math.abs(d - FRAME))
    expect(Math.max(...deltas(inputs).slice(60).map(d => Math.abs(d - FRAME)))).toBeGreaterThan(10_000)
    expect(offBy.filter(d => d < 1_000).length / offBy.length).toBeGreaterThan(0.9)
    expect(Math.max(...offBy)).toBeLessThan(5_000)
  })

  it('never stamps a frame later than captured, and always increases', () => {
    const inputs = jittered(480, 20_000, 7)
    const outputs = pace(inputs)
    outputs.forEach((out, i) => expect(out).toBeLessThanOrEqual(inputs[i]!))
    deltas(outputs).forEach(d => expect(d).toBeGreaterThan(0))
  })

  it('evens out a refresh cadence that alternates around the frame', () => {
    // 6 and 8 refreshes of a 165 Hz screen, as captured from a hidden tab.
    const refresh = 1_000_000 / 165
    const inputs = Array.from({ length: 240 }, (_, k) => 5_000_000 + refresh * (7 * k + (k % 2)))
    const settled = deltas(pace(inputs)).slice(60)
    settled.forEach(d => expect(Math.abs(d - 7 * refresh)).toBeLessThan(1_000))
  })

  it('keeps the gap of a dropped frame', () => {
    const inputs = jittered(200, 8_000).filter((_, k) => k !== 150)
    const outputs = deltas(pace(inputs))
    expect(outputs[149]! / FRAME).toBeCloseTo(2, 0)
  })

  it('starts over from the input after a pause', () => {
    const before = jittered(100, 8_000)
    const after = jittered(100, 8_000, 3).map(t => t + 30_000_000)
    const outputs = pace([
      ...before,
      ...after,
    ])
    expect(outputs[100]).toBe(after[0])
    expect(Math.max(...deltas(outputs.slice(150)).map(d => Math.abs(d - FRAME)))).toBeLessThan(5_000)
  })

  it('follows a source slightly slower than estimated', () => {
    const inputs = jittered(600, 10_000).map((t, k) => t + k * 300)
    const outputs = pace(inputs)
    const last = inputs.length - 1
    expect(inputs[last]! - outputs[last]!).toBeLessThan(15_000)
  })
})

describe('frameSchedule', () => {
  /** 23.976 fps in milliseconds, arriving up to `jitter` ms late, from 10 s on. */
  const arrivals = (count: number, jitter: number, seed = 1) => {
    const random = noise(seed)
    return Array.from({ length: count }, (_, k) => 10_000 + k * FRAME / 1000 + random() * jitter)
  }
  const schedule = (inputs: number[]) => {
    const s = new FrameSchedule()
    return inputs.map(t => s.due(t))
  }
  /** Refreshes of a 165 Hz screen between frames shown at the first refresh after they are due. */
  const refreshes = (due: number[]) => deltas(due.map(t => Math.ceil(t * 165 / 1000)))

  it('shows frames that arrive unevenly six and seven refreshes apart', () => {
    // As measured in the player: arrivals spread over 2 to 9 refreshes of 165 Hz.
    const inputs = arrivals(720, 25)
    const shown = refreshes(schedule(inputs)).slice(240)
    const arrived = refreshes(inputs).slice(240)
    const even = (gaps: number[]) => gaps.filter(n => n === 6 || n === 7).length / gaps.length
    expect(even(arrived)).toBeLessThan(0.5)
    expect(even(shown)).toBeGreaterThan(0.97)
  })

  it('is never due before the frame arrives, and holds it back no more than needed', () => {
    const inputs = arrivals(720, 25, 5)
    const due = schedule(inputs)
    due.forEach((t, i) => expect(t).toBeGreaterThanOrEqual(inputs[i]!))
    const held = due.slice(240).map((t, i) => t - inputs[240 + i]!)
    expect(Math.max(...held)).toBeLessThanOrEqual(50)
    expect(held.reduce((a, b) => a + b, 0) / held.length).toBeLessThan(20)
  })

  it('shows frames after a stall about as they come, without holding the others back for them', () => {
    // Frames 400 to 403 come together, 150 ms after frame 400 was due.
    const normal = arrivals(720, 10)
    const inputs = normal.map((t, k) => k >= 400 && k <= 403
      ? normal[400]! + 150 + (k - 400) * 0.1
      : t)
    const due = schedule(inputs)
    due.slice(400, 404).forEach((t, i) => expect(t - inputs[400 + i]!).toBeLessThanOrEqual(50))
    const held = (from: number) => due.slice(from).map((t, i) => t - inputs[from + i]!)
    expect(Math.max(...held(450))).toBeLessThan(25)
    // Once the stall is out of the lag window.
    expect(Math.max(...held(560))).toBeLessThan(12)
  })

  it('drops a frame duration that no longer holds after a stall', () => {
    // Playback starts faster than it goes on, as measured in the player: frames 38 ms apart, then a stall, then a film
    // at 23.976 fps captured on a 64 Hz timer (a hidden tab on Windows).
    const tick = 1000 / 64
    const random = noise(4)
    const start = Array.from({ length: 40 }, (_, k) => 10_000 + k * 38 + random() * 4)
    const from = start.at(-1)! + 200
    const film = Array.from({ length: 600 }, (_, k) => Math.ceil((from + k * FRAME / 1000 + random() * 6) / tick) * tick)
    const shown = refreshes(schedule([
      ...start,
      ...film,
    ])).slice(start.length + 240)
    expect(shown.filter(n => n === 6 || n === 7).length / shown.length).toBeGreaterThan(0.97)
  })

  it('drops a frame duration taken from the burst playback starts with', () => {
    // Recorded in the player: the first frames of a 30 fps video come in a burst, then on a 64 Hz timer. A duration
    // taken from the burst kept the grid falling behind, which restarted it with that duration every few frames.
    const inputs = recording.deltas.reduce<number[]>((at, d) => [
      ...at,
      at.at(-1)! + d,
    ], [10_000])
    const shown = refreshes(schedule(inputs)).slice(60)
    expect(shown.filter(n => n === 5 || n === 6).length / shown.length).toBeGreaterThan(0.97)
  })

  it('follows a playback rate correction', () => {
    // The engine plays a drifting video up to 5% faster for a while, then at its rate again.
    const random = noise(6)
    let at = 10_000
    const inputs = Array.from({ length: 900 }, (_, k) => {
      at += FRAME / 1000 / (k >= 300 && k < 600
        ? 1.05
        : 1)
      return at + random() * 20
    })
    const due = schedule(inputs)
    const even = (from: number, to: number) => {
      const gaps = refreshes(due.slice(from, to))
      return gaps.filter(n => n === 6 || n === 7).length / gaps.length
    }
    expect(even(420, 600)).toBeGreaterThan(0.95)
    expect(even(720, 900)).toBeGreaterThan(0.95)
    due.forEach((t, i) => expect(t - inputs[i]!).toBeLessThanOrEqual(50))
  })

  it('lowers the lag again once frames come evenly', () => {
    const inputs = [
      ...arrivals(360, 30),
      ...arrivals(720, 4, 9).map(t => t + 360 * FRAME / 1000),
    ]
    const due = schedule(inputs)
    const held = (from: number) => due.slice(from, from + 60).map((t, i) => t - inputs[from + i]!)
    expect(Math.max(...held(300))).toBeGreaterThan(15)
    expect(Math.max(...held(1000))).toBeLessThan(6)
  })
})
