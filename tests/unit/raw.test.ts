import { afterEach, expect, it, vi } from 'vitest'
import { RawSender } from '@/content/mirror/raw-sender'

const { grab, bitmap, clock, ticks } = vi.hoisted(() => {
  const clock = {
    set: vi.fn(),
    stop: vi.fn(),
  }
  return {
    grab: vi.fn(async () => null),
    bitmap: vi.fn(() => ({
      close: () => {},
    })),
    clock,
    ticks: vi.fn((_ms: number, _tick: () => void) => clock),
  }
})

vi.mock('@/content/ticks', () => ({ ticks }))
vi.mock('@/content/mirror/grabber', () => ({
  FrameGrabber: class {
    grab = grab
    bitmap = bitmap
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
    requestVideoFrameCallback: () => 1,
    cancelVideoFrameCallback: () => {},
  })
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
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

/** A Chrome video whose picture changes with `state.timestamp` (µs). */
function chromeVideo() {
  const state = { timestamp: 0 }
  vi.stubGlobal('MediaStreamTrackGenerator', class {})
  vi.stubGlobal('VideoFrame', class {
    timestamp = state.timestamp
    clone = () => ({
      timestamp: this.timestamp,
      close() {},
    })

    close() {}
  })
  const video = Object.assign(new EventTarget(), {
    readyState: 4,
    videoWidth: 3840,
    videoHeight: 2160,
    paused: false,
    currentTime: 0,
    playbackRate: 1,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 1 }),
    requestVideoFrameCallback: vi.fn(() => 7),
    cancelVideoFrameCallback: vi.fn(),
  })
  return { state, video }
}

it('sends bitmaps once the player can take them, and packs frames again when they get lost', () => {
  const { state, video } = chromeVideo()
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const send = vi.fn()
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', send, vi.fn())
  const tick = ticks.mock.calls[0]![1]
  const next = (at: number) => {
    now.mockReturnValue(at)
    state.timestamp = at * 1000
    tick()
  }
  try {
    next(0)
    expect(grab).toHaveBeenCalledTimes(1)
    sender.opened(true)
    next(40)
    next(80)
    expect(grab).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
    // At the video's own size: bitmaps cost no bytes.
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      width: 3840,
      height: 2160,
      bitmap: expect.anything(),
    }))
    sender.ack(Infinity)
    // The next three are never acknowledged.
    next(120)
    next(160)
    next(200)
    expect(send).toHaveBeenCalledTimes(5)
    next(1300)
    expect(send).toHaveBeenCalledTimes(5)
    expect(grab).toHaveBeenCalledTimes(2)
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})

it('rests its clock while paused or not shown, and wakes it for a new picture', () => {
  const { video } = chromeVideo()
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
  const tick = ticks.mock.calls[0]![1]
  try {
    tick()
    expect(clock.set).not.toHaveBeenCalled()
    video.paused = true
    tick()
    expect(clock.set).toHaveBeenLastCalledWith({ every: 4, rest: 200 })
    grab.mockClear()
    tick()
    expect(grab).not.toHaveBeenCalled()
    video.dispatchEvent(new Event('seeked'))
    expect(clock.set).toHaveBeenLastCalledWith({ every: 4, rest: 0 })
    tick()
    expect(grab).toHaveBeenCalledTimes(1)
    video.paused = false
    sender.setView({ width: 0, height: 0 })
    tick()
    expect(clock.set).toHaveBeenLastCalledWith({ every: 4, rest: 200 })
    sender.setView({ width: 320, height: 180 })
    expect(clock.set).toHaveBeenLastCalledWith({ every: 4, rest: 0 })
  }
  finally {
    sender.close()
  }
})

it('looks less often for the pictures of a slow video', () => {
  const { state, video } = chromeVideo()
  const now = vi.spyOn(performance, 'now')
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
  const tick = ticks.mock.calls[0]![1]
  const play = (fps: number, from: number) => {
    for (let i = 1; i <= 60; i++) {
      now.mockReturnValue(from + i * 1000 / fps)
      state.timestamp = (from + i * 1000 / fps) * 1000
      tick()
      sender.ack(Infinity)
    }
  }
  try {
    play(24, 0)
    expect(clock.set).toHaveBeenLastCalledWith({ every: 8, rest: 0 })
    play(60, 2500)
    expect(clock.set).toHaveBeenLastCalledWith({ every: 4, rest: 0 })
    expect(clock.set).toHaveBeenCalledTimes(2)
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})

it('has Chrome move a fast video on by itself while it plays', () => {
  const { state, video } = chromeVideo()
  const now = vi.spyOn(performance, 'now')
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
  const tick = ticks.mock.calls[0]![1]
  const play = (fps: number, from: number, to: number) => {
    for (let at = from; at < to; at += 1000 / fps) {
      now.mockReturnValue(at)
      state.timestamp = at * 1000
      tick()
      sender.ack(Infinity)
    }
  }
  try {
    // Chrome goes on for a second after each request.
    play(60, 0, 1990)
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(4)
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledTimes(3)
    // Pictures of a slow video stay up longer than a page stalls.
    play(24, 2000, 5000)
    const asked = video.requestVideoFrameCallback.mock.calls.length
    play(24, 5000, 8000)
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(asked)
    sender.close()
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledTimes(asked)
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})

it('holds bitmaps back as long as the player asks, whenever they come up', () => {
  const { state, video } = chromeVideo()
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const send = vi.fn()
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', send, vi.fn())
  const tick = ticks.mock.calls[0]![1]
  const at = (time: number, media?: number) => {
    now.mockReturnValue(time)
    state.timestamp = media ?? state.timestamp
    tick()
  }
  try {
    sender.opened(true)
    at(0, 0)
    // From here on, pictures come up 10 ms later than their stamps.
    for (let i = 1; i <= 9; i++) {
      at(i * 40 + 10, i * 40_000)
      at(i * 40 + 22)
      sender.ack(Infinity, 22)
    }
    send.mockClear()
    at(410, 400_000)
    expect(send).not.toHaveBeenCalled()
    at(416)
    expect(send).not.toHaveBeenCalled()
    at(422)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ timestamp: 400_000, age: 22, late: 10 }))
    // Paused: what is held goes first, then the picture the video stopped at.
    at(450, 440_000)
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    at(454)
    expect(send).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({ timestamp: 440_000, age: 14, late: 10 }))
    expect(send).toHaveBeenNthCalledWith(3, expect.objectContaining({ timestamp: 454_000, age: 0, late: 0 }))
    // Not shown: nothing is sent.
    video.paused = false
    at(490, 480_000)
    at(530, 520_000)
    send.mockClear()
    sender.setView({ width: 0, height: 0 })
    at(560)
    expect(send).not.toHaveBeenCalled()
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})

it('sends the next picture as soon as the player calls for it, one at a time', () => {
  const { state, video } = chromeVideo()
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const send = vi.fn()
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', send, vi.fn())
  const tick = ticks.mock.calls[0]![1]
  const at = (time: number, media?: number) => {
    now.mockReturnValue(time)
    state.timestamp = media ?? state.timestamp
    tick()
  }
  const sent = () => send.mock.calls.map(([{ timestamp }]) => timestamp)
  try {
    sender.opened(true)
    at(0, 0)
    sender.ack(0, 30)
    const [first] = sent()
    send.mockClear()
    // Nothing is waiting yet: the picture coming up afterwards is held back as usual.
    sender.next(first)
    at(20, 20_000)
    expect(send).not.toHaveBeenCalled()
    at(40, 40_000)
    now.mockReturnValue(41)
    sender.next(first)
    expect(sent()).toEqual([20_000])
    // The call was for the picture that is on its way by now.
    sender.next(first)
    expect(sent()).toEqual([20_000])
    // The player's call may still come: the picture waits a little longer than asked, but not without end.
    at(69)
    expect(sent()).toEqual([20_000])
    at(70)
    expect(sent()).toEqual([20_000, 40_000])
    // The player stopped calling.
    for (const time of [80, 100, 120, 140, 160, 180]) {
      at(time, time * 1000)
      sender.ack(Infinity, 30)
    }
    send.mockClear()
    at(200, 200_000)
    at(206)
    expect(sent()).toEqual([160_000])
    at(208)
    expect(sent()).toEqual([160_000, 180_000])
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})

it('keeps looking while the player owes acknowledgements, and sends the pictures once there is room', () => {
  const { state, video } = chromeVideo()
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const send = vi.fn()
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', send, vi.fn())
  const tick = ticks.mock.calls[0]![1]
  const next = (at: number) => {
    now.mockReturnValue(at)
    state.timestamp = at * 1000
    tick()
  }
  const sent = () => send.mock.calls.map(([{ timestamp }]) => Math.round(timestamp / 1000))
  try {
    sender.opened(true)
    // As many as the video shows in 150 ms.
    const first = [0, 16, 32, 48, 64, 80, 96, 112, 128]
    for (let i = 0; i < 11; i++)
      next(i * 16)
    expect(sent()).toEqual(first)
    sender.ack(128_000)
    tick()
    expect(sent()).toEqual([...first, 144, 160])
    // Only the latest are kept.
    for (let i = 11; i < 23; i++)
      next(i * 16)
    expect(sent().slice(11)).toEqual([176, 192, 208, 224, 240, 256, 272])
    sender.ack(272_000)
    tick()
    expect(sent().slice(18)).toEqual([320, 336, 352])
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})

it('keeps the latest pictures from the decoder, and gives one back whenever the player drew another', () => {
  const { state, video } = chromeVideo()
  const open: number[] = []
  class Frame {
    private closed = false
    constructor(source: Frame | object) {
      this.timestamp = source instanceof Frame
        ? source.timestamp
        : state.timestamp
      open.push(this.timestamp / 1000)
    }

    readonly timestamp: number
    clone = () => new Frame(this)
    close() {
      if (!this.closed)
        open.splice(open.indexOf(this.timestamp / 1000), 1)
      this.closed = true
    }
  }
  vi.stubGlobal('VideoFrame', Frame)
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const sender = new RawSender(video as unknown as HTMLVideoElement, 'rgtc', vi.fn(), vi.fn())
  const tick = ticks.mock.calls[0]![1]
  /** A picture comes up at `at`, and the player draws one 4 ms later. */
  const play = (at: number, called = true) => {
    now.mockReturnValue(at)
    state.timestamp = at * 1000
    tick()
    sender.ack(Infinity)
    now.mockReturnValue(at + 4)
    if (called)
      sender.next(0)
  }
  try {
    sender.opened(true)
    // Nobody calls yet.
    play(0, false)
    play(16, false)
    expect(open).toEqual([])
    sender.next(0)
    for (let at = 32; at <= 160; at += 16)
      play(at)
    expect(open).toEqual([112, 128, 144, 160])
    // It gets a texture back with the call only, and in any case before it runs out of them.
    play(176, false)
    expect(open).toEqual([112, 128, 144, 160, 176])
    sender.next(0)
    expect(open).toEqual([128, 144, 160, 176])
    for (const at of [192, 208, 224, 240])
      play(at, false)
    expect(open).toEqual([160, 176, 192, 208, 224, 240])
    // The player stopped drawing.
    play(288, false)
    expect(open).toEqual([])
    sender.next(0)
    play(304)
    play(320)
    expect(open).toEqual([304, 320])
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    tick()
    expect(open).toEqual([])
    video.paused = false
    for (let at = 336; at <= 400; at += 16)
      play(at)
    expect(open).toEqual([352, 368, 384, 400])
    // The video stands still at a picture that should be gone by now: it needs more of them. One look doesn't count.
    video.currentTime = 0.480
    tick()
    video.currentTime = 0.400
    tick()
    video.currentTime = 0.480
    tick()
    tick()
    expect(open).toEqual([352, 368, 384, 400])
    tick()
    expect(open).toEqual([])
    for (let at = 416; at <= 496; at += 16)
      play(at)
    expect(open).toEqual([464, 480, 496])
    sender.close()
    expect(open).toEqual([])
  }
  finally {
    sender.close()
    now.mockRestore()
  }
})
