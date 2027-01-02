import type { Candidate } from '@/core/types'
import { describe, expect, it } from 'vitest'
import { likeness, matchesDuration, sortCandidates } from '@/core/sync/candidates'

describe('candidates', () => {
  const base: Candidate = {
    id: 'a',
    width: 640,
    height: 360,
    visible: true,
    duration: 100,
    currentTime: 0,
    paused: true,
    readyState: 4,
  }

  it('matches durations with tolerance', () => {
    expect(matchesDuration(100, 0)).toBe(true)
    expect(matchesDuration(101, 100)).toBe(true)
    expect(matchesDuration(30, 100)).toBe(false)
    expect(matchesDuration(-1, -1)).toBe(true)
    expect(matchesDuration(0, 100)).toBe(false)
  })

  it('drops tiny videos and ranks playing, large ones first', () => {
    const sorted = sortCandidates([
      {
        ...base,
        id: 'tiny',
        width: 10,
        height: 10,
        visible: false,
        readyState: 0,
      },
      { ...base, id: 'small' },
      {
        ...base,
        id: 'big',
        width: 1280,
        height: 720,
      },
      { ...base, id: 'playing', paused: false },
    ])
    expect(sorted.map(c => c.id)).toEqual(['big', 'playing', 'small'])
  })

  it('leaves out ads played over the video', () => {
    const sorted = sortCandidates([
      base,
      {
        ...base,
        id: 'ad',
        duration: 15,
        paused: false,
        ad: true,
      },
    ])
    expect(sorted.map(c => c.id)).toEqual(['a'])
  })

  it('tells videos of a length apart by where they are, their size and their source', () => {
    const second = { ...base, width: 480, height: 270 }
    const place = { index: 1, width: 480, height: 270 }
    expect(likeness(second, 1, place)).toBeGreaterThan(likeness(base, 0, place))
    // Its source tells more: the page may list its videos in another order.
    const moved = { ...base, source: 'https://x/b.mp4' }
    expect(likeness(moved, 0, { ...place, source: 'https://x/b.mp4' }))
      .toBeGreaterThan(likeness({ ...second, source: 'https://x/a.mp4' }, 1, { ...place, source: 'https://x/b.mp4' }))
    expect(likeness(base, 0, undefined)).toBe(0)
  })
})
