import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RateControl } from '@/content/video/rate-control'

vi.mock('@/content/ticks', () => ({
  ticks: (ms: number, run: () => void) => {
    const timer = setInterval(run, ms)
    return {
      stop: () => clearInterval(timer),
    }
  },
}))

function make() {
  const video = { playbackRate: 1 }
  return {
    video,
    rate: new RateControl(video as HTMLVideoElement),
  }
}

describe('rate control', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('knows its own changes, also when several events show the last one', () => {
    const { video, rate } = make()
    rate.command(1.02)
    rate.command(1.05)
    expect(video.playbackRate).toBe(1.05)
    expect(rate.changed()).toBe(false)
    expect(rate.changed()).toBe(false)
    expect(rate.locked).toBe(false)
  })

  it('keeps a rate the user picked as the base rate', () => {
    const { video, rate } = make()
    video.playbackRate = 1.5
    expect(rate.changed()).toBe(true)
    expect(rate.base).toBe(1.5)
  })

  it('leaves the rate alone once the page put its own back', () => {
    const { video, rate } = make()
    rate.command(1.05)
    video.playbackRate = 1
    expect(rate.changed()).toBe(false)
    expect(rate.locked).toBe(true)
    rate.command(1.03, 100)
    vi.advanceTimersByTime(200)
    expect(video.playbackRate).toBe(1)
  })

  it('takes a change a while after its own for the user\'s', () => {
    const { video, rate } = make()
    rate.command(1.05)
    vi.advanceTimersByTime(2500)
    video.playbackRate = 2
    expect(rate.changed()).toBe(true)
    expect(rate.locked).toBe(false)
  })

  it('goes back to the base rate after a timed one', () => {
    const { video, rate } = make()
    rate.base = 1.25
    rate.command(1.3, 500)
    vi.advanceTimersByTime(490)
    expect(video.playbackRate).toBe(1.3)
    vi.advanceTimersByTime(20)
    expect(video.playbackRate).toBe(1.25)
  })

  it('a new rate, or the user\'s, replaces a timed one', () => {
    const { video, rate } = make()
    rate.base = 1
    rate.command(1.05, 500)
    rate.command(1.02)
    vi.advanceTimersByTime(1000)
    expect(video.playbackRate).toBe(1.02)

    rate.command(1.05, 3000)
    vi.advanceTimersByTime(2500)
    video.playbackRate = 2
    expect(rate.changed()).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(video.playbackRate).toBe(2)
  })

  it('drops drift correction in the end, unless the page has the say', () => {
    const { video, rate } = make()
    rate.base = 1.5
    rate.command(1.53)
    rate.dispose()
    expect(video.playbackRate).toBe(1.5)

    const other = make()
    other.rate.base = 1.5
    other.rate.locked = true
    other.rate.dispose()
    expect(other.video.playbackRate).toBe(1)
  })
})
