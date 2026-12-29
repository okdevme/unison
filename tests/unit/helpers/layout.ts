import type { Rect } from '@/core/layout/geometry'
import type { Slot } from '@/core/layout/types'
import { expect } from 'vitest'

export const box = { w: 1600, h: 900 }
export const slot = (id: string, rect: Rect): Slot => ({ id, rect })

export function expectRect(actual: Rect, expected: Rect) {
  expect(actual.x).toBeCloseTo(expected.x, 6)
  expect(actual.y).toBeCloseTo(expected.y, 6)
  expect(actual.w).toBeCloseTo(expected.w, 6)
  expect(actual.h).toBeCloseTo(expected.h, 6)
}
