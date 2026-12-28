import { describe, expect, it } from 'vitest'
import { CountedStamps, FrameStamps } from '@/core/timing/stamps'

/** 24 fps in microseconds. */
const FRAME = 1_000_000 / 24

/** Deterministic noise in [0, 1). */
function noise(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state / 2 ** 31
  }
}

const deltas = (values: number[]) => values.slice(1).map((v, i) => v - values[i]!)

/** Frame `k` of a video played from media time `from` at wall time `at`, picked up up to `jitter` late. */
function pickUps(count: number, jitter: number, { from = 0, at = 5_000_000, rate = 1, seed = 1 } = {}) {
  const random = noise(seed)
  return Array.from({ length: count }, (_, k) => ({
    media: from + k * FRAME,
    now: at + k * FRAME / rate + random() * jitter,
  }))
}

describe('frameStamps', () => {
  it('stamps each frame once', () => {
    const stamps = new FrameStamps()
    expect(stamps.stamp(0, 1, 1000)).toBe(1000)
    expect(stamps.stamp(0, 1, 5000)).toBeNull()
    expect(stamps.stamp(FRAME, 1, 50_000)).not.toBeNull()
  })

  it('stamps frames picked up unevenly evenly', () => {
    const stamps = new FrameStamps()
    const out = pickUps(240, 20_000).map(p => stamps.stamp(p.media, 1, p.now)!)
    // Settles on the earliest pick ups, then follows the media times exactly.
    for (const d of deltas(out).slice(60))
      expect(d).toBeCloseTo(FRAME, 6)
  })

  it('never stamps a frame later than it was picked up', () => {
    const stamps = new FrameStamps()
    for (const p of pickUps(240, 20_000))
      expect(stamps.stamp(p.media, 1, p.now)!).toBeLessThanOrEqual(p.now)
  })

  it('keeps raw media time through an early pickup and resets on a seek', () => {
    const stamps = new FrameStamps('raw')
    expect(stamps.stamp(0, 1, 0)).toBe(0)
    expect(stamps.stamp(42000, 1, 16000)).toBe(42000)
    expect(stamps.stamp(84000, 1, 90000)).toBe(84000)
    expect(stamps.stamp(3000000, 1, 100000)).toBe(100000)
  })

  it('goes on evenly for hours with stamps that run ahead since a burst at the start', () => {
    const stamps = new FrameStamps('raw')
    const period = 1_000_000 / 60
    const random = noise(3)
    let last = -Infinity
    let uneven = 0
    for (let n = 0; n < 60 * 60 * 60 * 2; n++) {
      // The first pictures come up 140 ms early; the video's clock is slower than the wall clock by 70 ms an hour.
      const now = n * period * (1 - 0.07 / 3600) - Math.min(n, 9) * 15_500 + random() * 8000
      const stamp = stamps.stamp(n * period, 1, now)!
      uneven += Number(n > 0 && Math.abs(stamp - last - period) > 1)
      last = stamp
    }
    expect(uneven).toBe(0)
  })

  it('never goes back in time where pictures that ran ahead start over', () => {
    const stamps = new FrameStamps('raw')
    const period = 1_000_000 / 60
    let last = -Infinity
    for (let n = 0; n < 600; n++) {
      const now = 1_000_000 + n * period - Math.min(n, 9) * 14_000
      // Seeks far ahead, and back, while playing.
      const media = n * period + (n >= 300
        ? 60_000_000
        : 0) - (n >= 450
        ? 90_000_000
        : 0)
      const stamp = stamps.stamp(media, 1, now)!
      expect(stamp - last).toBeGreaterThan(period / 2)
      last = stamp
    }
  })

  it('tells how long after its stamp a frame is typically picked up', () => {
    const stamps = new FrameStamps('raw')
    stamps.stamp(0, 1, 0)
    for (let i = 1; i < 60; i++) {
      stamps.stamp(i * FRAME, 1, i * FRAME + (i % 2
        ? 9000
        : i % 4
          ? 5000
          : 20000))
    }
    expect(stamps.lateness).toBeCloseTo(9000, 3)
    // Started over, it stays the same: the player knows it.
    expect(stamps.stamp(0, 1, 9_000_000)).toBeCloseTo(9_000_000 - 9000, 3)
    expect(stamps.lateness).toBeCloseTo(9000, 3)
  })

  it('scales media times by the playback rate', () => {
    const stamps = new FrameStamps()
    const out = pickUps(120, 0, { rate: 1.25 }).map(p => stamps.stamp(p.media, 1.25, p.now)!)
    for (const d of deltas(out))
      expect(d).toBeCloseTo(FRAME / 1.25, 6)
  })

  it('starts over after a pause', () => {
    const stamps = new FrameStamps()
    for (const p of pickUps(10, 0))
      stamps.stamp(p.media, 1, p.now)
    // The next frame shows two seconds later.
    const now = 5_000_000 + 10 * FRAME + 2_000_000
    expect(stamps.stamp(10 * FRAME, 1, now)).toBe(now)
  })

  it('starts over after seeking back', () => {
    const stamps = new FrameStamps()
    for (const p of pickUps(10, 0, { from: 60_000_000 }))
      stamps.stamp(p.media, 1, p.now)
    const now = 5_000_000 + 10 * FRAME
    expect(stamps.stamp(1_000_000, 1, now)).toBe(now)
  })

  it('keeps stamps from running ahead after seeking forward', () => {
    const stamps = new FrameStamps()
    for (const p of pickUps(10, 0))
      stamps.stamp(p.media, 1, p.now)
    const now = 5_000_000 + 10 * FRAME
    expect(stamps.stamp(30_000_000, 1, now)).toBe(now)
  })
})

describe('countedStamps', () => {
  /** Pictures picked up 0 to 4 ms late, every 40th 11 ms: gaps of up to 28 ms between pictures 16.7 ms apart. */
  const late = (n: number) => n % 40 === 20
    ? 11
    : (n * 7 % 5)

  it('stamps pictures evenly however late they are picked up', () => {
    const stamps = new CountedStamps()
    const period = 1000 / 60
    const out = Array.from({ length: 600 }, (_, n) => stamps.stamp(n, 1, n * period + late(n)))
    const gaps = out.slice(120).map((at, i, all) => i
      ? at - all[i - 1]!
      : period).slice(1)
    expect(Math.max(...gaps)).toBeLessThan(period + 0.7)
    expect(Math.min(...gaps)).toBeGreaterThan(period - 0.7)
  })

  it('leaves room for pictures that were not picked up', () => {
    const stamps = new CountedStamps()
    const out: number[] = []
    for (let n = 0; n < 300; n++) {
      if (n % 50 !== 49)
        out[n] = stamps.stamp(n, 1, n * 20 + late(n))
    }
    expect(out[250]! - out[248]!).toBeCloseTo(40, 0)
  })

  it('keeps to the pictures while the playback rate changes', () => {
    const stamps = new CountedStamps()
    let at = 0
    const off: number[] = []
    for (let n = 0; n < 600; n++) {
      const rate = n > 300 && n < 400
        ? 1.05
        : 1
      at += 1000 / 60 / rate
      off.push(stamps.stamp(n, rate, at) - at)
    }
    expect(Math.max(...off.slice(120).map(Math.abs))).toBeLessThan(3)
  })

  it('starts over after a pause, and with a picture taken again', () => {
    const stamps = new CountedStamps()
    for (let n = 0; n < 200; n++)
      stamps.stamp(n, 1, n * 20)
    expect(stamps.stamp(199, 1, 3995)).toBe(3995)
    expect(stamps.stamp(200, 1, 9000)).toBe(9000)
    expect(stamps.stamp(201, 1, 9024)).toBe(9024)
  })
})
