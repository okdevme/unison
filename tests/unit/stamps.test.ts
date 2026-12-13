import { describe, expect, it } from 'vitest'
import { FrameStamps } from '@/core/stamps'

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
