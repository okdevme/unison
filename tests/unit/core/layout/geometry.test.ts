import { describe, expect, it } from 'vitest'
import { aspectLabel, aspectOf } from '@/core/layout/geometry'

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
