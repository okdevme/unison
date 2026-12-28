import type { Candidate } from '@/core/types'
import { describe, expect, it } from 'vitest'
import { matchesDuration, sortCandidates } from '@/core/sync/candidates'
import { urlKey } from '@/core/sync/url-key'
import { formatTime, parseTime } from '@/lib/time'

describe('time', () => {
  it('formats', () => {
    expect(formatTime(0)).toBe('0:00')
    expect(formatTime(83.456, { millis: true })).toBe('1:23.456')
    expect(formatTime(3723)).toBe('1:02:03')
    expect(formatTime(-5.5, { millis: true })).toBe('-0:05.500')
    expect(formatTime(null)).toBe('--:--')
  })

  it('parses', () => {
    expect(parseTime('83.5')).toBe(83.5)
    expect(parseTime('1:23.5')).toBe(83.5)
    expect(parseTime('1:02:03')).toBe(3723)
    expect(parseTime('-0:05')).toBe(-5)
    expect(parseTime('+2')).toBe(2)
    expect(parseTime('12,5')).toBe(12.5)
    expect(parseTime('90:00')).toBe(5400)
    expect(parseTime('1:60')).toBeNull()
    expect(parseTime('abc')).toBeNull()
    expect(parseTime('')).toBeNull()
  })

  it('round-trips', () => {
    for (const v of [0, 1.5, 59.999, 61.25, 3600.001, -12.3]) {
      expect(parseTime(formatTime(v, { millis: true }))).toBeCloseTo(v, 3)
    }
  })
})

describe('urlKey', () => {
  it('reduces YouTube URLs to the video id', () => {
    const key = 'youtube:dQw4w9WgXcQ'
    expect(urlKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL1')).toBe(key)
    expect(urlKey('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe(key)
    expect(urlKey('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(key)
    expect(urlKey('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(key)
    expect(urlKey('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe(key)
  })

  it('keeps identifying parts of other URLs', () => {
    expect(urlKey('https://videos.example.org/item/view/123/s1e2?utm_source=x#player')).toBe('https://videos.example.org/item/view/123/s1e2')
    expect(urlKey('https://www.example.com/watch/?id=5&t=10')).toBe('https://example.com/watch?id=5')
    expect(urlKey('https://example.com/watch?id=5')).not.toBe(urlKey('https://example.com/watch?id=6'))
  })
})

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
