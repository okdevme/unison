import { describe, expect, it } from 'vitest'
import { AnchoredClock } from '@/core/page/anchored-clock'

describe('anchoredClock', () => {
  it('takes the content position from the element, through the last anchor', () => {
    const clock = new AnchoredClock()
    // The element's timeline starts 20 s ahead of the content (slates, ads).
    clock.anchorAt(979.68, 959.68)
    // The player's own position is a timer's tick behind; the element's is exact.
    expect(clock.read(980.1, 959.9, false)).toEqual({
      time: expect.closeTo(960.1, 5),
      seeking: false,
    })
  })

  it('tells the player\'s position until it is anchored again after a seek of the element', () => {
    const clock = new AnchoredClock()
    clock.anchorAt(979.68, 959.68)
    clock.invalidate()
    // The element's timeline was rebuilt: its time has nothing to do with the old anchor any more.
    expect(clock.read(21.4, 601.29, true)).toEqual({ time: 601.29, seeking: true })
    clock.anchorAt(21.4, 601.4)
    expect(clock.read(22.4, 602.2, false).time).toBeCloseTo(602.4)
  })

  it('follows the player when it moves elsewhere before its element (its own controls)', () => {
    const clock = new AnchoredClock()
    clock.anchorAt(935.3, 915.3)
    expect(clock.read(935.8, 925.8, false)).toEqual({ time: 925.8, seeking: true })
  })

  it('stays where it is while paused', () => {
    const clock = new AnchoredClock()
    clock.anchorAt(100, 80)
    expect(clock.read(100, 80, false)).toEqual({ time: 80, seeking: false })
  })
})
