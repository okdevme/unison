import { describe, expect, it } from 'vitest'
import { snapMove, snapResize, snapTargets } from '@/core/layout/snap'
import { box, expectRect } from '../../helpers/layout'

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
