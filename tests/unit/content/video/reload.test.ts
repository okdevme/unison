import type { Resume } from '@/content/video/reload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { redirect } from '@/content/video/reload'

function resume(patch: Partial<Resume> = {}): Resume {
  return {
    time: 10,
    at: Date.now(),
    paused: false,
    rate: 2,
    ...patch,
  }
}

describe('commands while a video loads again', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a pause stops it where it would have been by then', () => {
    const r = resume()
    vi.advanceTimersByTime(1500)
    redirect(r, {
      at: Date.now(),
      paused: true,
    })
    expect(r).toEqual({
      time: 13,
      at: Date.now(),
      paused: true,
      rate: 2,
    })
  })

  it('a paused video stays where it is until played', () => {
    const r = resume({ paused: true })
    vi.advanceTimersByTime(1500)
    redirect(r, {
      at: Date.now(),
      paused: false,
    })
    expect(r).toMatchObject({ time: 10, paused: false })
  })

  it('a seek moves it, as of when it was told', () => {
    const r = resume()
    const at = Date.now()
    vi.advanceTimersByTime(300)
    redirect(r, { at, time: 50, rate: 1 })
    expect(r).toEqual({ time: 50, at, paused: false, rate: 1 })
  })
})
