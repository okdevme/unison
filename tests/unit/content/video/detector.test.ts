import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isLoadingFirstFrame } from '@/content/video/detector'

function stream({ readyState = 1, preload = null as string | null, src = 'blob:https://example.com/1' } = {}) {
  return {
    readyState,
    currentSrc: src,
    getAttribute: () => preload,
  } as unknown as HTMLVideoElement & { readyState: number }
}

describe('streams loading their first frame', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('HTMLMediaElement', { HAVE_METADATA: 1 })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('also where the page leaves preloading to the browser, as YouTube does', () => {
    expect(isLoadingFirstFrame(stream())).toBe(true)
    expect(isLoadingFirstFrame(stream({ preload: 'auto' }))).toBe(true)
    expect(isLoadingFirstFrame(stream({ preload: '' }))).toBe(true)
  })

  it('not those to load no more than their length, nor files, nor others', () => {
    expect(isLoadingFirstFrame(stream({ preload: 'metadata' }))).toBe(false)
    expect(isLoadingFirstFrame(stream({ preload: 'none' }))).toBe(false)
    expect(isLoadingFirstFrame(stream({ src: 'https://example.com/1.mp4' }))).toBe(false)
    expect(isLoadingFirstFrame(stream({ readyState: 0 }))).toBe(false)
    expect(isLoadingFirstFrame(stream({ readyState: 2 }))).toBe(false)
  })

  it('isn\'t waited for forever, but anew each time', () => {
    const video = stream()
    expect(isLoadingFirstFrame(video)).toBe(true)
    vi.advanceTimersByTime(19_000)
    expect(isLoadingFirstFrame(video)).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(isLoadingFirstFrame(video)).toBe(false)
    video.readyState = 4
    expect(isLoadingFirstFrame(video)).toBe(false)
    video.readyState = 1
    expect(isLoadingFirstFrame(video)).toBe(true)
  })
})
