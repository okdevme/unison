import type { Rect } from '@/core/layout/geometry'
import { describe, expect, it } from 'vitest'
import { cutOut, layerAlphas, onPixels, pictureOnPixels } from '@/core/layout/stage'

/** Whether the point is inside of the path by the even-odd rule (corners are taken as square). */
function shows(clip: string, px: number, py: number): boolean {
  const rects = [
    ...clip.matchAll(/M([\d.-]+) ([\d.-]+)h([\d.-]+)(a[^v]+)?v([\d.-]+)/g),
  ].map(([, x, y, w, arc, h]) => {
    const r = arc
      ? Number.parseFloat(arc.slice(1))
      : 0
    return {
      x: Number(x) - r,
      y: Number(y),
      w: Number(w) + 2 * r,
      h: Number(h) + 2 * r,
    }
  })
  return rects.filter(r => px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h).length % 2 === 1
}

describe('cutOut', () => {
  const size = { w: 1000, h: 600 }

  it('leaves a slot whole that nothing covers', () => {
    expect(cutOut(size, [])).toBeNull()
    expect(cutOut(size, [
      {
        x: 1200,
        y: 0,
        w: 100,
        h: 100,
        radius: 10,
      },
    ])).toBeNull()
  })

  it('cuts out what covers the slot, also where several do', () => {
    const holes: Rect[] = [
      { x: 100, y: 100, w: 400, h: 300 },
      { x: 300, y: 200, w: 400, h: 300 },
      { x: 400, y: 50, w: 200, h: 300 },
      { x: 900, y: 500, w: 300, h: 300 },
    ]
    const clip = cutOut(size, holes.map(h => ({ ...h, radius: 10 })))!
    for (let x = -25; x < 1100; x += 50) {
      for (let y = -25; y < 700; y += 25) {
        const covered = holes.some(h => x > h.x && x < h.x + h.w && y > h.y && y < h.y + h.h)
        expect(shows(clip, x, y), `${x}, ${y}`).toBe(!covered)
      }
    }
  })

  it('rounds the corners of the holes, not those of what they share', () => {
    const clip = cutOut(size, [
      {
        x: 10,
        y: 20,
        w: 100,
        h: 50,
        radius: 8,
      },
      {
        x: 60,
        y: 20,
        w: 100,
        h: 50,
        radius: 0,
      },
    ])!
    expect(clip).toContain('M18 20h84a8 8 0 0 1 8 8v34a8 8 0 0 1 -8 8h-84a8 8 0 0 1 -8 -8v-34a8 8 0 0 1 8 -8z')
    expect(clip).toContain('M60 20h100v50h-100v-50z')
    expect(clip).toContain('M60 20h50v50h-50v-50z')
  })
})

describe('layerAlphas', () => {
  /** The brightness of the stage after drawing a tile with a picture of `picture` over `below`. */
  const drawn = (tile: { alpha: number, dim: number }, picture: number, below: number) => {
    const alphas = layerAlphas(tile)
    return (below * (1 - alphas.black)) * (1 - alphas.picture) + picture * alphas.picture
  }

  it('covers what is below like the element of the tile', () => {
    for (const alpha of [0, 0.4, 1]) {
      for (const dim of [0.5, 1])
        expect(drawn({ alpha, dim }, 0.8, 0.6)).toBeCloseTo(0.6 * (1 - alpha) + 0.8 * dim * alpha)
    }
  })
})

it('puts pictures on whole device pixels, with even sides', () => {
  const r = { x: 10.3, y: 20.6, w: 101.2, h: 57.4 }
  expect(onPixels(r, 1)).toEqual({ x: 10, y: 21, w: 101, h: 57 })
  expect(pictureOnPixels(r, 1)).toEqual({ x: 10, y: 21, w: 102, h: 58 })
  expect(pictureOnPixels(r, 1.5)).toEqual({ x: 15, y: 31, w: 152, h: 86 })
})
