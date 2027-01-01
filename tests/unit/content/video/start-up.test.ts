import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StartUp } from '@/content/video/start-up'

let clicked: boolean

beforeEach(() => {
  vi.useFakeTimers()
  clicked = false
  vi.stubGlobal('navigator', {
    userActivation: {
      get hasBeenActive() {
        return clicked
      },
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function make(readyState: number, applies = true) {
  const startUp = new StartUp({ readyState, playbackRate: 1 } as HTMLVideoElement, applies)
  const command = () => startUp.onCommand({
    at: Date.now(),
    time: 20,
    paused: true,
  })
  return { startUp, command }
}

describe('a player starting up', () => {
  it('does as it likes until Unison tells where the video is to be', () => {
    const { startUp, command } = make(4)
    expect(startUp.active).toBe(false)
    startUp.onCommand({
      at: Date.now(),
      rate: 1,
    })
    expect(startUp.active).toBe(false)
    command()
    expect(startUp.active).toBe(true)
    expect(startUp.wanted).toMatchObject({ time: 20, paused: true })
    startUp.onCommand({
      at: Date.now(),
      time: 30,
      paused: false,
    })
    expect(startUp.wanted).toMatchObject({ time: 30, paused: false })
  })

  it('is early until then, in a page nobody touched', () => {
    const { startUp, command } = make(4)
    expect(startUp.early).toBe(true)
    clicked = true
    expect(startUp.early).toBe(false)
    clicked = false
    command()
    expect(startUp.early).toBe(false)
    const late = make(4).startUp
    vi.advanceTimersByTime(10_001)
    expect(late.early).toBe(false)
  })

  it('has some seconds for it after the video loaded, in a page nobody touched', () => {
    const { startUp, command } = make(4)
    command()
    vi.advanceTimersByTime(8000)
    startUp.onLoaded()
    vi.advanceTimersByTime(8000)
    expect(startUp.active).toBe(true)
    clicked = true
    expect(startUp.active).toBe(false)
    clicked = false
    vi.advanceTimersByTime(2001)
    expect(startUp.active).toBe(false)
  })

  it('takes its time if the video was bound before it loaded, also in a page that was clicked', () => {
    clicked = true
    const { startUp, command } = make(0)
    command()
    vi.advanceTimersByTime(60_000)
    expect(startUp.active).toBe(true)
    startUp.onLoaded()
    expect(startUp.active).toBe(true)
    startUp.loading = false
    expect(startUp.active).toBe(false)
  })

  it('has what it moved put back after that time as well, unless the user took over', () => {
    const { startUp, command } = make(4)
    command()
    expect(startUp.putsBack).toBe(false)
    startUp.moved = true
    vi.advanceTimersByTime(10_001)
    expect(startUp.active).toBe(false)
    expect(startUp.putsBack).toBe(true)
    clicked = true
    expect(startUp.putsBack).toBe(false)
  })

  it('is over once the user presses something', () => {
    const { startUp, command } = make(0)
    command()
    startUp.end()
    expect(startUp.active).toBe(false)
  })

  it('is nothing to put right for a video that loads before Unison tells anything', () => {
    clicked = true
    const { startUp, command } = make(0)
    startUp.onLoaded()
    command()
    expect(startUp.active).toBe(false)
  })

  it('tells of its position itself if it is driven through the page', () => {
    const { startUp, command } = make(0, false)
    command()
    expect(startUp.active).toBe(false)
  })
})
