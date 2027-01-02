import { describe, expect, it } from 'vitest'
import { grows, lengthFrom } from '@/content/video/timeline'

describe('length on a page\'s timeline', () => {
  it('is the end of the slider that is where the video is', () => {
    expect(lengthFrom({ now: 61, max: 2400 }, 'progress-bar', 60.4)).toBe(2400)
    expect(lengthFrom({ now: 0, max: 2400 }, '', 0)).toBe(2400)
  })

  it('is no other slider\'s, whatever its name', () => {
    expect(lengthFrom({ now: 50, max: 2400 }, 'seek', 600)).toBeNull()
    expect(lengthFrom({ now: 2, max: 40 }, 'volume', 1)).toBeNull()
    expect(lengthFrom({ now: 0, max: 1 }, 'progress', 0)).toBeNull()
    expect(lengthFrom({ now: Number.NaN, max: 2400 }, 'progress', 0)).toBeNull()
  })

  it('is not told by shares of it', () => {
    for (const max of [100, 1000, 10_000])
      expect(lengthFrom({ now: 2, max }, 'seek', 3)).toBeNull()
  })

  it('is unknown at the live edge', () => {
    expect(lengthFrom({ now: 3600, max: 3604 }, 'seek', 3600)).toBeNull()
  })

  it('grows by itself for live streams only', () => {
    expect(grows(3600, 3610, 10)).toBe(true)
    expect(grows(3600, 3624, 12)).toBe(true)
    expect(grows(3600, 3600, 10)).toBe(false)
    // Corrected once more is loaded.
    expect(grows(1419, 1420, 10)).toBe(false)
    // Another video.
    expect(grows(600, 1420, 10)).toBe(false)
  })
})
