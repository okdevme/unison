import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Navigation } from '@/content/video/navigation'

const SOURCE = 'https://cdn.example.com/serve/x/file.mp4'

function make({ readyState = 4, gone = false, interrupted = false } = {}) {
  const host = {
    left: vi.fn(),
    stayed: vi.fn(),
    interrupted: vi.fn(() => interrupted),
  }
  const isGone = vi.fn(() => gone)
  const video = { readyState, currentSrc: SOURCE }
  const navigation = new Navigation(video as HTMLVideoElement, host, isGone)
  const load = (source: string) => {
    navigation.onDropped()
    video.currentSrc = source
    navigation.onLoading()
    navigation.onLoaded()
  }
  return { navigation, host, load }
}

describe('a page changing its address', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('still shows the video if nothing happens to it', () => {
    const { navigation, host } = make()
    navigation.navigated(true)
    expect(host.stayed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3000)
    expect(host.stayed).toHaveBeenCalledOnce()
    expect(host.left).not.toHaveBeenCalled()
  })

  it('has moved on once its element loads something else, also a good while later', () => {
    const { navigation, host, load } = make()
    navigation.navigated(true)
    vi.advanceTimersByTime(20_000)
    load('blob:https://example.com/2')
    expect(host.left).toHaveBeenCalledOnce()
  })

  it('has moved on if its element just did', () => {
    const { navigation, host, load } = make()
    load('https://cdn.example.com/serve/y/file.mp4')
    vi.advanceTimersByTime(500)
    navigation.navigated(true)
    expect(host.left).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(10_000)
    expect(host.stayed).not.toHaveBeenCalled()
  })

  it('may load the video only then', () => {
    const { navigation, host, load } = make({ readyState: 0 })
    navigation.navigated(true)
    load('blob:https://example.com/1')
    vi.advanceTimersByTime(3000)
    expect(host.left).not.toHaveBeenCalled()
    expect(host.stayed).toHaveBeenCalledOnce()
  })

  it('may load the same file again, from another server', () => {
    const { navigation, host, load } = make()
    navigation.navigated(true)
    load('https://cdn2.example.com/download/x/file.mp4?token=1')
    vi.advanceTimersByTime(3000)
    expect(host.left).not.toHaveBeenCalled()
    expect(host.stayed).toHaveBeenCalledOnce()
  })

  it('has moved on if its element is left without a video', () => {
    const { navigation, host } = make()
    navigation.navigated(true)
    navigation.onDropped()
    vi.advanceTimersByTime(9000)
    expect(host.left).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3000)
    expect(host.left).toHaveBeenCalledOnce()
  })

  it('has moved on if it hides the video, but not while an ad does', () => {
    const hidden = make({ gone: true })
    hidden.navigation.navigated(true)
    vi.advanceTimersByTime(3000)
    expect(hidden.host.left).toHaveBeenCalledOnce()

    const ad = make({ gone: true, interrupted: true })
    ad.navigation.navigated(true)
    vi.advanceTimersByTime(9000)
    expect(ad.host.left).not.toHaveBeenCalled()
  })

  it('may come back to the video\'s address, and load it again there', () => {
    const { navigation, host, load } = make()
    navigation.navigated(true)
    navigation.navigated(false)
    load('blob:https://example.com/2')
    vi.advanceTimersByTime(5000)
    expect(host.left).not.toHaveBeenCalled()
  })
})
