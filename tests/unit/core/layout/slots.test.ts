import { describe, expect, it } from 'vitest'
import { FULL } from '@/core/layout/geometry'
import { expandSlot, remapOrder, syncOrder } from '@/core/layout/slots'
import { slot } from '../../helpers/layout'

describe('slots', () => {
  const small = { x: 0.6, y: 0.6, w: 0.3, h: 0.3 }

  it('expanding moves the slot to the bottom when nothing covers the canvas', () => {
    const slots = [
      slot('a', { x: 0, y: 0, w: 0.5, h: 1 }),
      slot('b', small),
    ]
    expect(expandSlot(slots, 1)).toEqual([
      slot('b', FULL),
      slots[0],
    ])
  })

  it('expanding swaps place and stacking position with the slot covering the canvas', () => {
    const slots = [
      slot('a', FULL),
      slot('b', small),
    ]
    expect(expandSlot(slots, 1)).toEqual([
      slot('b', FULL),
      slot('a', small),
    ])
  })

  it('keeps videos with their slots when slots are reordered or removed', () => {
    const before = [
      slot('s1', FULL),
      slot('s2', small),
      slot('s3', small),
    ]
    expect(remapOrder(['a', 'b', null], before, [before[2], before[0], before[1]])).toEqual([null, 'a', 'b'])
    expect(remapOrder(['a', 'b', 'c'], before, [before[0], before[2]])).toEqual(['a', 'c', 'b'])
  })

  it('fills empty slots before adding new ones and frees the slots of removed videos', () => {
    expect(syncOrder(['a', null, 'c'], ['a', 'c', 'd'], 3)).toEqual({
      order: ['a', 'd', 'c'],
      added: ['d'],
    })
    expect(syncOrder(['a', 'b'], ['a', 'b', 'c'], 2)).toEqual({
      order: ['a', 'b', 'c'],
      added: ['c'],
    })
    expect(syncOrder(['a', 'b', 'c'], ['a', 'c'], 3).order).toEqual(['a', null, 'c'])
    expect(syncOrder(['a', 'b', 'c'], ['a', 'c'], 2).order).toEqual(['a', 'c'])
  })
})
