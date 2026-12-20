import { afterEach, expect, it, vi } from 'vitest'
import { RawSender } from '@/content/raw'

const { grab, ticks } = vi.hoisted(() => ({
  grab: vi.fn(async () => null),
  ticks: vi.fn((_ms: number, _tick: () => void) => () => {}),
}))

vi.mock('@/content/ticks', () => ({ ticks }))
vi.mock('@/content/grabber', () => ({
  FrameGrabber: class {
    grab = grab
    dispose() {}
  },
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('picks up distinct Chrome pictures while a hidden video’s frame counter stands still', () => {
  let timestamp = 0
  const close = vi.fn()
  vi.stubGlobal('MediaStreamTrackGenerator', class {})
  vi.stubGlobal('VideoFrame', class {
    timestamp = timestamp
    close = close
  })
  const video = Object.assign(new EventTarget(), {
    readyState: 4,
    videoWidth: 3840,
    videoHeight: 2160,
    paused: false,
    currentTime: 0,
    playbackRate: 1,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 1 }),
  })
  const sender = new RawSender(video as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
  const tick = ticks.mock.calls[0]![1]
  try {
    tick()
    tick()
    timestamp = 16667
    tick()
    expect(grab).toHaveBeenCalledTimes(2)
    expect(grab).toHaveBeenNthCalledWith(1, expect.objectContaining({ timestamp: 0 }), expect.anything(), 'rgtc')
    expect(grab).toHaveBeenNthCalledWith(2, expect.objectContaining({ timestamp }), expect.anything(), 'rgtc')
    expect(close).toHaveBeenCalledTimes(3)
    expect(grab.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]!)
    sender.setView({ width: 0, height: 0 })
    timestamp = 33333
    tick()
    expect(grab).toHaveBeenCalledTimes(2)
  }
  finally {
    sender.close()
  }
})

it('draws a playing video without a size to wake its suspended decoding, then sends its picture', () => {
  const drawImage = vi.fn()
  vi.stubGlobal('OffscreenCanvas', class {
    getContext = () => ({ drawImage })
  })
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const video = Object.assign(new EventTarget(), {
    readyState: 1,
    videoWidth: 0,
    videoHeight: 0,
    paused: false,
    currentTime: 50,
    playbackRate: 1,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 1 }),
  })
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
  const tick = ticks.mock.calls[0]![1]
  try {
    tick()
    expect(drawImage).not.toHaveBeenCalled()
    video.readyState = 4
    sender.setView({ width: 0, height: 0 })
    tick()
    expect(drawImage).not.toHaveBeenCalled()
    sender.setView({ width: 320, height: 180 })
    tick()
    tick()
    expect(drawImage).toHaveBeenCalledTimes(1)
    now.mockReturnValue(1000)
    tick()
    expect(drawImage).toHaveBeenCalledTimes(2)
    expect(grab).not.toHaveBeenCalled()
    Object.assign(video, { videoWidth: 320, videoHeight: 180 })
    tick()
    expect(drawImage).toHaveBeenCalledTimes(2)
    expect(grab).toHaveBeenCalledTimes(1)
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})
