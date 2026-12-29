import type { CopyClock } from '@/core/copy/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tellClock } from '@/content/mirror/copy-clock'

vi.mock('@/content/ticks', () => ({
  ticks: (ms: number, run: () => void) => {
    const timer = setInterval(run, ms)
    return {
      stop: () => clearInterval(timer),
    }
  },
}))

/** A video whose time moves on every 40 ms, as in Firefox. */
class FakeVideo extends EventTarget {
  seeking = false
  paused = true
  ended = false
  readyState = 4
  playbackRate = 1
  /** When it began to play, and where. */
  private since = 0
  private from = 0

  get currentTime() {
    return this.paused || this.seeking || performance.now() < this.since
      ? this.from
      : this.from + Math.floor((performance.now() - this.since) / 40) * 0.04
  }

  set currentTime(time: number) {
    this.from = time
    this.since = performance.now()
  }

  tell(type: string) {
    this.dispatchEvent(new Event(type))
  }

  /** Plays `late` ms after it was told to. */
  play(late: number) {
    this.since = performance.now() + late
    this.paused = false
    this.tell('play')
    this.tell('playing')
  }

  pause() {
    this.from = this.currentTime
    this.paused = true
    this.tell('pause')
  }
}

describe('clock of a video for its copy', () => {
  let video: FakeVideo
  let told: CopyClock[]
  let stop: () => void

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
    video = new FakeVideo()
    told = []
    stop = tellClock(video as unknown as HTMLVideoElement, clock => told.push(clock))
  })
  afterEach(() => {
    stop()
    vi.useRealTimers()
  })

  it('tells at once where a video stands', () => {
    expect(told.at(-1)).toMatchObject({ time: 0, still: true, waiting: false })
    video.currentTime = 12
    video.seeking = true
    video.tell('seeking')
    expect(told.at(-1)).toMatchObject({ time: 12, still: true, waiting: true })
    video.seeking = false
    video.tell('seeked')
    expect(told.at(-1)).toMatchObject({ time: 12, still: true, waiting: false })
  })

  it('has a video that was told to play stand still until its time moves on', () => {
    video.play(150)
    expect(told.at(-1)).toMatchObject({ time: 0, still: true })
    vi.advanceTimersByTime(140)
    expect(told.at(-1)).toMatchObject({ time: 0, still: true })
    vi.advanceTimersByTime(100)
    expect(told.at(-1)).toMatchObject({ still: false })
  })

  it('tells the time of a playing video within a few milliseconds', () => {
    video.play(0)
    const started = Date.now()
    vi.advanceTimersByTime(5000)
    const playing = told.filter(clock => !clock.still).slice(2)
    expect(playing.length).toBeGreaterThan(6)
    expect(playing.length).toBeLessThan(14)
    for (const clock of playing)
      expect(Math.abs(clock.time * 1000 - (clock.at - started))).toBeLessThan(21)
  })

  it('tells at once when it stops, and nothing after it is over', () => {
    video.play(0)
    vi.advanceTimersByTime(1000)
    video.pause()
    expect(told.at(-1)).toMatchObject({ time: video.currentTime, still: true })
    stop()
    const count = told.length
    vi.advanceTimersByTime(2000)
    video.tell('seeking')
    expect(told).toHaveLength(count)
  })
})
