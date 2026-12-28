import type { Rect, Slot } from '@/core/layout/layout'
import { describe, expect, it } from 'vitest'
import {
  aspectLabel,
  aspectOf,
  autoLayout,
  copyName,
  expandSlot,
  FULL,
  newSlotRect,
  remapOrder,
  snapMove,
  snapResize,
  snapTargets,
  syncOrder,
  untitledName,
} from '@/core/layout/layout'

const box = { w: 1600, h: 900 }
const slot = (id: string, rect: Rect): Slot => ({ id, rect })

function expectRect(actual: Rect, expected: Rect) {
  expect(actual.x).toBeCloseTo(expected.x, 6)
  expect(actual.y).toBeCloseTo(expected.y, 6)
  expect(actual.w).toBeCloseTo(expected.w, 6)
  expect(actual.h).toBeCloseTo(expected.h, 6)
}

describe('aspect ratios', () => {
  it('recognises popular ratios and reduces the rest', () => {
    expect(aspectOf(1920, 1080)).toEqual({ w: 16, h: 9 })
    expect(aspectOf(1440, 900)).toEqual({ w: 16, h: 10 })
    expect(aspectOf(2560, 1080)).toEqual({ w: 64, h: 27 })
    expect(aspectOf(1000, 300)).toEqual({ w: 10, h: 3 })
  })

  it('labels close ratios by their popular name and the rest as x:1', () => {
    expect(aspectLabel({ w: 16, h: 9 })).toBe('16:9')
    expect(aspectLabel({ w: 64, h: 27 })).toBe('21:9')
    expect(aspectLabel({ w: 683, h: 384 })).toBe('16:9')
    expect(aspectLabel({ w: 1.85, h: 1 })).toBe('1.85:1')
    expect(aspectLabel({ w: 72, h: 43 })).toBe('1.67:1')
    expect(aspectLabel({ w: 32, h: 19 })).toBe('1.68:1')
    expect(aspectLabel({ w: 5, h: 2 })).toBe('5:2')
  })
})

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
})

describe('snapping', () => {
  const others = [
    { x: 100, y: 100, w: 400, h: 225 },
  ]
  const targets = snapTargets(others, box)

  it('snaps a moved rect to the canvas center and reports the guide', () => {
    const start = { x: 0, y: 500, w: 200, h: 100 }
    const { rect, guides } = snapMove(start, 696, 0, targets, box, 8)
    expect(rect.x).toBe(700)
    expect(guides).toContainEqual({ axis: 'x', at: 800 })
  })

  it('snaps to the edge of another slot and stays inside the canvas', () => {
    const start = { x: 900, y: 600, w: 200, h: 100 }
    expect(snapMove(start, -395, 0, targets, box, 8).rect.x).toBe(500)
    expect(snapMove(start, 5000, 5000, targets, box, 8).rect).toEqual({ x: 1400, y: 800, w: 200, h: 100 })
  })

  it('keeps the picture ratio and the opposite corner while resizing', () => {
    const start = { x: 1000, y: 500, w: 320, h: 180 }
    const { rect } = snapResize(start, 'se', 160, 10, {
      lock: 16 / 9,
      magnet: 16 / 9,
      targets,
      box,
      threshold: 0,
      min: 40,
    })
    expectRect(rect, { x: 1000, y: 500, w: 480, h: 270 })
    const nw = snapResize(start, 'nw', 160, 90, {
      lock: 16 / 9,
      magnet: 16 / 9,
      targets,
      box,
      threshold: 0,
      min: 40,
    })
    expectRect(nw.rect, { x: 1160, y: 590, w: 160, h: 90 })
  })

  it('snaps the moving edge of a locked resize', () => {
    const start = { x: 1000, y: 500, w: 320, h: 180 }
    const { rect } = snapResize(start, 'se', 276, 0, {
      lock: 16 / 9,
      magnet: 16 / 9,
      targets,
      box,
      threshold: 8,
      min: 40,
    })
    expect(rect.x + rect.w).toBe(1600)
    expect(rect.w / rect.h).toBeCloseTo(16 / 9)
  })

  it('draws a free resize to the picture ratio when close to it', () => {
    const start = { x: 1000, y: 300, w: 320, h: 100 }
    const { rect } = snapResize(start, 's', 0, 77, {
      lock: null,
      magnet: 16 / 9,
      targets,
      box,
      threshold: 6,
      min: 40,
    })
    expect(rect.h).toBeCloseTo(180)
    const free = snapResize(start, 's', 0, 40, {
      lock: null,
      magnet: 16 / 9,
      targets,
      box,
      threshold: 6,
      min: 40,
    })
    expect(free.rect.h).toBe(140)
  })
})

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

describe('names', () => {
  it('numbers untitled layouts and copies', () => {
    expect(untitledName([])).toBe('Untitled')
    expect(untitledName(['Untitled', 'Untitled 2'])).toBe('Untitled 3')
    expect(copyName('PiP', ['PiP', 'PiP copy'])).toBe('PiP copy 2')
  })
})
