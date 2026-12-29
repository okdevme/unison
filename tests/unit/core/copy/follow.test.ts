import { describe, expect, it } from 'vitest'
import { correction, covers, IN_BEAT, lateInBeat, lateness, MAX_FIX, periodOf } from '@/core/copy/follow'

function ranges(...list: [number, number][]) {
  return {
    length: list.length,
    start: (i: number) => list[i]![0],
    end: (i: number) => list[i]![1],
  }
}

describe('keeping a copy in step', () => {
  it('leaves it alone when it is close', () => {
    expect(correction(0)).toBeNull()
    expect(correction(-12)).toBeNull()
  })

  it('makes up what is missing by another speed for a moment', () => {
    for (const off of [
      -900,
      -80,
      16,
      40,
      200,
    ]) {
      const right = correction(off)
      if (!right || right === 'seek')
        throw new Error(`no speed for ${off}`)
      expect((right.rate - 1) * right.ms).toBeCloseTo(off)
      expect(Math.abs(right.rate - 1)).toBeLessThanOrEqual(0.5)
      expect(right.ms).toBeLessThanOrEqual(2000)
    }
  })

  it('seeks when it is far off', () => {
    expect(correction(MAX_FIX + 1)).toBe('seek')
    expect(correction(-5000)).toBe('seek')
  })

  it('tells how late a video is by when its pictures were shown', () => {
    for (const refresh of [
      1000 / 165,
      1000 / 144,
      1000 / 75,
    ]) {
      // Each at the first change of the screen from when it was due.
      const offs = Array.from({ length: 30 }, (_, i) => {
        const due = 5 + i * 1000 / 60
        return Math.ceil(due / refresh) * refresh - i * 1000 / 60
      })
      const { late, within } = lateness(offs, refresh)
      expect(within).toBeLessThan(2)
      expect(Math.abs(late - 5)).toBeLessThanOrEqual(within + 1e-6)
    }
  })

  it('leaves out what Firefox showed too late, or told wrong', () => {
    // A film's: each a bit sooner than the one before, then 35 ms later again.
    const film = Array.from({ length: 30 }, (_, i) => 4 + (30 - i * 1.3 + 35) % 35)
    expect(Math.abs(lateness(film, 6).late - 4)).toBeLessThan(4)
    expect(lateness([
      9,
      -30,
      7,
      8,
    ], 6).late).toBe(5)
    expect(lateness([5], 6).late).toBe(2)
  })

  it('knows when the pictures\' own moments can\'t be told', () => {
    // At 60 Hz, all pictures of 60 fps wait equally long for the screen, at 120 Hz as well.
    expect(lateness(Array.from<number>({ length: 30 }).fill(21), 1000 / 60).within).toBeCloseTo(1000 / 120)
    expect(lateness(Array.from<number>({ length: 30 }).fill(21), 1000 / 120).within).toBeCloseTo(1000 / 240)
    expect(1000 / 240).toBeGreaterThan(IN_BEAT)
  })

  it('knows the frame rate once it saw enough', () => {
    const at = (rate: number, seconds: number) => ({
      time: Math.round(seconds * 1000),
      count: 7 + Math.round(seconds * rate),
    })
    expect(periodOf(at(60, 1), at(60, 2))).toBe(0)
    expect(periodOf(at(60, 1), at(60, 5))).toBeCloseTo(1000 / 60, 9)
    expect(periodOf(at(60 / 1.001, 1), at(60 / 1.001, 6.006))).toBeCloseTo(1001 / 60, 9)
    // A film, and one with pictures missing.
    expect(periodOf(at(24, 1), at(24, 5))).toBeNull()
    expect(periodOf(at(60, 1), { time: 5000, count: 200 })).toBeNull()
  })

  it('has pictures come half a picture after those of another video', () => {
    const period = 1000 / 60
    const other = { at: 1000, period }
    for (const own of [
      1000,
      1003,
      1008,
      1012,
      1016,
      5432.1,
    ]) {
      for (const off of [
        -14,
        -4,
        0,
        9,
        14,
        120,
      ]) {
        const late = lateInBeat(off, { at: own, period }, other)
        expect(Math.abs(late)).toBeLessThanOrEqual(15)
        const apart = (((own + late - off - other.at) % period) + period) % period
        expect(apart).toBeCloseTo(period / 2)
      }
    }
    // Once there, it stays.
    const there = lateInBeat(4, { at: 1000 + period / 2 + 0.5, period }, other)
    expect(correction(4 - there, IN_BEAT)).toBeNull()
  })

  it('knows whether there is something to play', () => {
    const buffered = ranges([0.08, 5], [10, 20])
    expect(covers(buffered, 0, 1)).toBe(true)
    expect(covers(buffered, 4, 5.5)).toBe(false)
    expect(covers(buffered, 7, 7)).toBe(false)
    expect(covers(buffered, 12, 12.5)).toBe(true)
  })
})
