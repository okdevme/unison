import { describe, expect, it } from 'vitest'
import { autoLayout, newSlotRect } from '@/core/layout/auto'
import { box, expectRect } from '../../helpers/layout'

describe('auto layout', () => {
  it('fills the box with a single video of the same ratio', () => {
    expectRect(autoLayout([16 / 9], box)[0], { x: 0, y: 0, w: 1600, h: 900 })
  })

  it('places two wide videos side by side in a wide box', () => {
    const [a, b] = autoLayout([16 / 9, 16 / 9], box, 10)
    expect(a.y).toBeCloseTo(b.y)
    expect(a.x + a.w + 10).toBeCloseTo(b.x)
    expect(a.w).toBeCloseTo(795)
  })

  it('stacks two wide videos in a tall box', () => {
    const [a, b] = autoLayout([16 / 9, 16 / 9], { w: 900, h: 1600 })
    expect(a.x).toBeCloseTo(b.x)
    expect(b.y).toBeCloseTo(a.y + a.h)
    expect(a.w).toBeCloseTo(900)
  })

  it('centers a shorter last row', () => {
    const rects = autoLayout([1, 1, 1], { w: 200, h: 200 })
    expect(rects).toHaveLength(3)
    expect(rects[2].x).toBeCloseTo((200 - rects[2].w) / 2)
    expect(rects[2].y).toBeGreaterThan(rects[0].y)
  })

  it('places new slots in the bottom-right corner, shifted while taken', () => {
    const first = newSlotRect(16 / 9, 16 / 9)
    expect(first.x + first.w).toBeCloseTo(0.97)
    expect(first.w).toBeCloseTo(1 / 3)
    expect(first.h).toBeCloseTo(1 / 3)
    const second = newSlotRect(16 / 9, 16 / 9, [first])
    expect(second.x).toBeLessThan(first.x)
  })

  it('centers a new slot on a point, kept inside the canvas', () => {
    const middle = newSlotRect(16 / 9, 16 / 9, [], { x: 0.5, y: 0.5 })
    expect(middle.x + middle.w / 2).toBeCloseTo(0.5)
    expect(middle.y + middle.h / 2).toBeCloseTo(0.5)
    const corner = newSlotRect(16 / 9, 16 / 9, [], { x: 0.99, y: 0.01 })
    expect(corner.x + corner.w).toBeCloseTo(1)
    expect(corner.y).toBe(0)
  })
})
