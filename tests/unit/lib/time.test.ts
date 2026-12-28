import { describe, expect, it } from 'vitest'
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
