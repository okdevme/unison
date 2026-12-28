import type { Media } from '@/content/video/media'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HoldPoint } from '@/content/video/hold'

/** A video playing from 0 at `rate`. */
function make(rate = 1) {
  const start = Date.now()
  const video = { playbackRate: rate }
  const media = {
    video,
    get time() {
      return (Date.now() - start) / 1000 * video.playbackRate
    },
  } as unknown as Media
  let playing = true
  const reached = vi.fn(() => {
    playing = false
  })
  const hold = new HoldPoint(media, () => playing, reached)
  return {
    hold,
    reached,
    pause: () => {
      playing = false
    },
  }
}

describe('hold point', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is reached once, by the rate the video plays at', () => {
    const { hold, reached } = make(2)
    hold.at = 10
    hold.check()
    vi.advanceTimersByTime(4990)
    expect(reached).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20)
    expect(reached).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(reached).toHaveBeenCalledTimes(1)
  })

  it('is reached at once when the video is past it already', () => {
    const { hold, reached } = make()
    vi.advanceTimersByTime(3000)
    hold.at = 2
    hold.check()
    expect(reached).toHaveBeenCalledTimes(1)
  })

  it('counts only for a video that plays, and has one', () => {
    const { hold, reached, pause } = make()
    hold.check()
    hold.at = 5
    hold.check()
    pause()
    vi.advanceTimersByTime(10_000)
    expect(reached).not.toHaveBeenCalled()
  })

  it('is not waited for any more once cleared', () => {
    const { hold, reached } = make()
    hold.at = 5
    hold.check()
    hold.clear()
    vi.advanceTimersByTime(10_000)
    expect(reached).not.toHaveBeenCalled()
  })
})
