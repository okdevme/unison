import type { Candidate } from '@/core/types'
import { describe, expect, it } from 'vitest'
import { matchesDuration, sortCandidates } from '@/core/sync/candidates'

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
})
