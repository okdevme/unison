import type { CopyClock, CopyOp } from '@/core/copy/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CopyPicture } from '@/player/pictures/copy-picture'

/** A video element that plays, seeks and shows pictures by the test's clock. */
class FakeVideo extends EventTarget {
  src = ''
  readyState = 0
  duration = Number.NaN
  paused = true
  seeking = false
  ranges: [number, number][] = []
  seeks: number[] = []
  private from = 0
  private since = 0
  private rate = 1
  private callbacks = new Map<number, (now: number, metadata: unknown) => void>()
  private next = 0
  private shown = 0

  get buffered() {
    return {
      length: this.ranges.length,
      start: (i: number) => this.ranges[i]![0],
      end: (i: number) => this.ranges[i]![1],
    }
  }

  get currentTime() {
    return this.paused || this.seeking
      ? this.from
      : this.from + (performance.now() - this.since) / 1000 * this.rate
  }

  set currentTime(time: number) {
    this.seeks.push(time)
    this.from = time
    this.seeking = true
    setTimeout(() => {
      this.seeking = false
      this.since = performance.now()
      this.dispatchEvent(new Event('seeked'))
    }, 100)
  }

  get playbackRate() {
    return this.rate
  }

  set playbackRate(rate: number) {
    this.from = this.currentTime
    this.since = performance.now()
    this.rate = rate
  }

  async play() {
    this.since = performance.now()
    this.paused = false
  }

  pause() {
    this.from = this.currentTime
    this.paused = true
  }

  requestVideoFrameCallback(callback: (now: number, metadata: unknown) => void) {
    this.callbacks.set(++this.next, callback)
    return this.next
  }

  cancelVideoFrameCallback(id: number) {
    this.callbacks.delete(id)
  }

  load() {}
  removeAttribute() {
    this.src = ''
  }

  /** Shows the picture that is due. */
  present() {
    if (this.paused || this.seeking || this.readyState < 2)
      return
    const callbacks = [
      ...this.callbacks.values(),
    ]
    this.callbacks.clear()
    for (const callback of callbacks) {
      callback(performance.now(), {
        expectedDisplayTime: performance.now(),
        presentedFrames: ++this.shown,
        mediaTime: this.currentTime,
      })
    }
  }
}

class FakeBuffer extends EventTarget {
  updating = false
  timestampOffset = 0
  appendWindowStart = 0
  appendWindowEnd = Infinity
  done: unknown[] = []
  full = false
  private run(what: unknown) {
    this.done.push(what)
    this.updating = true
    setTimeout(() => {
      this.updating = false
      this.dispatchEvent(new Event('updateend'))
    }, 5)
  }

  buffered = {
    length: 0,
    start: () => 0,
    end: () => 0,
  }

  appendBuffer(data: ArrayBuffer) {
    if (this.full)
      throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
    this.run(data.byteLength)
  }

  remove(from: number, to: number) {
    this.run([from, to])
  }
}

describe('copy of a video', () => {
  let video: FakeVideo
  let buffer: FakeBuffer
  let copy: CopyPicture
  let shown: number
  let failed: number
  let feed: (op: CopyOp) => void
  let frames: ReturnType<typeof setInterval>

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
    video = new FakeVideo()
    buffer = new FakeBuffer()
    shown = failed = 0
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
      hidden: false,
      createElement: () => video,
    }))
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:1',
      revokeObjectURL: () => {},
    })
    vi.stubGlobal('requestAnimationFrame', (run: (now: number) => void) => setTimeout(() => run(performance.now()), 16))
    vi.stubGlobal('MediaSource', class extends EventTarget {
      readyState = 'open'
      constructor() {
        super()
        setTimeout(() => this.dispatchEvent(new Event('sourceopen')), 1)
      }

      addSourceBuffer() {
        return buffer
      }

      endOfStream() {
        buffer.done.push('end')
      }
    })
    copy = new CopyPicture(() => shown++, () => failed++)
    const port = {
      onmessage: null as ((e: { data: CopyOp }) => void) | null,
      close: () => {},
    }
    copy.receive(port as unknown as MessagePort)
    feed = data => port.onmessage!({ data })
    frames = setInterval(() => video.present(), 16)
  })
  afterEach(() => {
    clearInterval(frames)
    copy.close()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const clock = (time: number, more: Partial<CopyClock> = {}): CopyClock => ({
    time,
    at: performance.timeOrigin + performance.now(),
    rate: 1,
    still: false,
    waiting: false,
    ...more,
  })

  /** The page fed it from `from` to `to`. */
  function filled(from: number, to: number) {
    feed({ op: 'source', type: 'video/webm; codecs="vp9"' })
    vi.advanceTimersByTime(5)
    video.ranges = [
      [from, to],
    ]
    video.readyState = 4
  }

  /** The video goes on from `time`, and tells where it is every 500 ms. */
  function plays(time: number, ms: number) {
    for (let at = 0; at < ms; at += 500) {
      copy.follow(clock(time + at / 1000))
      vi.advanceTimersByTime(500)
    }
    return time + ms / 1000
  }

  it('does to its buffer what the page did, one after the other', () => {
    const append = (bytes: number): CopyOp => ({
      op: 'append',
      data: new ArrayBuffer(bytes),
      offset: 3,
      from: 1,
      to: 60,
    })
    feed({ op: 'source', type: 'video/webm; codecs="vp9"' })
    feed(append(10))
    feed({ op: 'remove', from: 0, to: 2 })
    feed(append(20))
    feed({ op: 'end' })
    vi.advanceTimersByTime(3)
    expect(buffer.done).toEqual([10])
    vi.advanceTimersByTime(50)
    expect(buffer.done).toEqual([
      10,
      [0, 2],
      20,
      'end',
    ])
    expect(buffer).toMatchObject({ timestampOffset: 3, appendWindowStart: 1, appendWindowEnd: 60 })
  })

  it('waits for room, and goes on once there is some', () => {
    feed({ op: 'source', type: 'video/webm; codecs="vp9"' })
    buffer.full = true
    feed({
      op: 'append',
      data: new ArrayBuffer(10),
      offset: 0,
      from: 0,
      to: Infinity,
    })
    vi.advanceTimersByTime(700)
    expect(buffer.done).toEqual([])
    buffer.full = false
    vi.advanceTimersByTime(600)
    expect(buffer.done).toEqual([10])
    expect(failed).toBe(0)
  })

  it('shows the picture a paused video stands at', () => {
    filled(0, 20)
    copy.follow(clock(12.5, { still: true }))
    expect(video.seeks).toEqual([12.5])
    expect(shown).toBe(0)
    vi.advanceTimersByTime(200)
    expect(shown).toBe(1)
    copy.follow(clock(12.5, { still: true }))
    expect(video.seeks).toHaveLength(1)
    copy.follow(clock(8, { still: true }))
    vi.advanceTimersByTime(200)
    expect(video.currentTime).toBe(8)
    expect(video.paused).toBe(true)
  })

  it('goes to where a playing video is, and keeps together with it', () => {
    filled(0, 60)
    const now = plays(30, 4000)
    expect(shown).toBe(1)
    expect(video.paused).toBe(false)
    expect(Math.abs(video.currentTime - now)).toBeLessThan(0.02)
    expect(video.playbackRate).toBe(1)
  })

  it('makes up for being late by playing faster for a moment, without another seek', () => {
    filled(0, 60)
    let now = plays(30, 4000)
    const seeks = video.seeks.length
    now += 0.3
    now = plays(now, 500)
    expect(video.playbackRate).toBeGreaterThan(1.1)
    now = plays(now, 4000)
    expect(video.playbackRate).toBe(1)
    expect(Math.abs(video.currentTime - now)).toBeLessThan(0.02)
    expect(video.seeks).toHaveLength(seeks)
  })

  it('fails when it has nothing to show for some seconds, but not while its video waits, too', () => {
    filled(0, 5)
    for (let i = 0; i < 20; i++) {
      copy.follow(clock(30, { still: true, waiting: true }))
      vi.advanceTimersByTime(500)
    }
    expect(failed).toBe(0)
    plays(30, 5000)
    expect(failed).toBe(1)
  })

  it('rests while the player is hidden', () => {
    filled(0, 60)
    plays(10, 3000)
    ;(document as { hidden: boolean }).hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    expect(video.paused).toBe(true)
    let now = plays(13, 10_000)
    expect(video.paused).toBe(true)
    expect(failed).toBe(0)
    ;(document as { hidden: boolean }).hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    now = plays(now, 4000)
    expect(Math.abs(video.currentTime - now)).toBeLessThan(0.02)
  })

  it('loads a video that is a file once more, unless the server sends another', () => {
    copy.load('https://example.com/a.mp4', 120)
    expect(video.src).toBe('https://example.com/a.mp4')
    video.duration = 120.02
    video.readyState = 4
    video.dispatchEvent(new Event('loadedmetadata'))
    const now = plays(50, 4000)
    expect(shown).toBe(1)
    expect(Math.abs(video.currentTime - now)).toBeLessThan(0.02)
    copy.load('https://example.com/b.mp4', 60)
    video.duration = 9
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(failed).toBe(1)
  })
})
