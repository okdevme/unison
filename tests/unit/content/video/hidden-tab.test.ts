import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HiddenTab } from '@/content/video/hidden-tab'

class FakeVideo extends EventTarget {
  paused = false
  /** Every state of the sound, as Chrome sees them. */
  sounds: [boolean, number][] = []
  /** Chrome pauses a video that gets sound in a page nothing was clicked in. */
  strict = false
  inPicture = false
  private sound = { muted: true, volume: 1 }

  matches() {
    return this.inPicture
  }

  get muted() {
    return this.sound.muted
  }

  set muted(muted: boolean) {
    this.change({ muted })
  }

  get volume() {
    return this.sound.volume
  }

  set volume(volume: number) {
    this.change({ volume })
  }

  private change(sound: Partial<FakeVideo['sound']>) {
    Object.assign(this.sound, sound)
    this.sounds.push([this.muted, this.volume])
    if (this.strict && !this.muted && this.volume > 0)
      this.paused = true
  }
}

let page: EventTarget & { hidden: boolean }
let clicked: boolean
let abort: AbortController

function make(setUp: (video: FakeVideo) => void = () => {}) {
  const video = new FakeVideo()
  setUp(video)
  video.sounds = []
  const silenced = vi.fn()
  const tab = new HiddenTab(video as unknown as HTMLVideoElement, silenced, abort.signal)
  return { video, tab, silenced }
}

function hide(hidden = true) {
  page.hidden = hidden
  page.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  page = Object.assign(new EventTarget(), { hidden: false })
  clicked = true
  abort = new AbortController()
  vi.stubGlobal('document', page)
  vi.stubGlobal('navigator', {
    userActivation: {
      get hasBeenActive() {
        return clicked
      },
    },
  })
})

afterEach(() => {
  abort.abort()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a pause in a hidden tab', () => {
  const audible = (video: FakeVideo) => (video.muted = false)

  it('is the page\'s as the tab is left, not the user\'s media key later', () => {
    const { tab } = make(audible)
    expect(tab.causes('pause', 0)).toBe(false)
    hide()
    vi.advanceTimersByTime(40)
    expect(tab.causes('pause', 0)).toBe(true)
    vi.advanceTimersByTime(10_000)
    expect(tab.causes('pause', 0)).toBe(false)
  })

  it('is the user\'s after a press in the page, which may be shown in its own window', () => {
    const { tab } = make(audible)
    hide()
    vi.advanceTimersByTime(40)
    expect(tab.causes('pause', Date.now())).toBe(false)
  })

  it('is the page\'s right after Unison played the video, unless it keeps refusing', () => {
    const { tab } = make(audible)
    hide()
    vi.advanceTimersByTime(5000)
    for (let i = 0; i < 5; i++) {
      tab.onCommand()
      vi.advanceTimersByTime(60)
      expect(tab.causes('pause', 0)).toBe(true)
      vi.advanceTimersByTime(1500)
    }
    tab.onCommand()
    vi.advanceTimersByTime(60)
    expect(tab.causes('pause', 0)).toBe(false)
  })

  it.each(['chrome', 'firefox'])('is the page\'s for a muted video shortly after its tab is left, and from then on (%s)', (browser) => {
    vi.stubEnv('CHROME', (browser === 'chrome') as never)
    const { tab } = make()
    vi.advanceTimersByTime(5000)
    hide()
    vi.advanceTimersByTime(2200)
    expect(tab.causes('pause', 0)).toBe(true)
    // Yahoo looks at it every 2 s, or whenever timers of a hidden tab run.
    for (const ms of [1000, 2000, 3000, 4000, 5000]) {
      tab.onCommand()
      vi.advanceTimersByTime(ms)
      expect(tab.causes('pause', 0)).toBe(true)
    }
    // Its page left it alone this time: paused in Firefox's picture-in-picture window, which it doesn't tell of.
    hide(false)
    vi.advanceTimersByTime(5000)
    hide()
    vi.advanceTimersByTime(4000)
    expect(tab.causes('pause', 0)).toBe(false)
  })

  it('is never believed of a page that only looks at its video now and then, which plays in between', () => {
    clicked = false
    const { tab } = make()
    hide()
    vi.advanceTimersByTime(5000)
    for (let i = 0; i < 20; i++) {
      tab.onCommand()
      // Timers of hidden tabs run once a second.
      vi.advanceTimersByTime(990)
      expect(tab.causes('pause', 0)).toBe(true)
    }
  })

  it('may come a little later in a page seen pausing its video as it was left', () => {
    const { tab } = make(audible)
    hide()
    vi.advanceTimersByTime(40)
    tab.causes('pause', 0)
    // As often as it likes: the video plays in between.
    for (let i = 0; i < 20; i++) {
      tab.onCommand()
      vi.advanceTimersByTime(2000)
      expect(tab.causes('pause', 0)).toBe(true)
    }
    vi.advanceTimersByTime(3000)
    expect(tab.causes('pause', 0)).toBe(false)
  })

  it('is never the user\'s for a video without sound so far', () => {
    clicked = false
    const { video, tab } = make()
    hide()
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(8000)
      expect(tab.causes('pause', 0)).toBe(true)
    }
    video.muted = false
    video.dispatchEvent(new Event('volumechange'))
    expect(tab.causes('pause', 0)).toBe(false)
  })

  it('is the user\'s in a picture-in-picture window', () => {
    clicked = false
    const { video, tab } = make()
    hide()
    vi.advanceTimersByTime(5000)
    video.inPicture = true
    expect(tab.causes('pause', 0)).toBe(false)
  })

  it('is the user\'s again once the tab is shown', () => {
    clicked = false
    const { tab } = make()
    hide()
    hide(false)
    vi.advanceTimersByTime(40)
    expect(tab.causes('play', 0)).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(tab.causes('play', 0)).toBe(false)
    expect(tab.causes('pause', 0)).toBe(false)
  })
})

describe('a muted video', () => {
  it('passes for one with sound, its settings as they were', () => {
    const { video } = make(v => (v.volume = 0.7))
    expect(video.sounds.some(([muted, volume]) => !muted && volume > 0)).toBe(true)
    // Never heard.
    expect(video.sounds.every(([muted, volume]) => muted || volume <= 1e-6)).toBe(true)
    expect([video.muted, video.volume]).toEqual([true, 0.7])
    // Once is enough, until the element loads something else.
    const changes = video.sounds.length
    hide()
    expect(video.sounds).toHaveLength(changes)
    video.dispatchEvent(new Event('loadstart'))
    video.dispatchEvent(new Event('playing'))
    expect(video.sounds.length).toBeGreaterThan(changes)
  })

  it('also does so at volume 0', () => {
    const { video } = make((v) => {
      v.muted = false
      v.volume = 0
    })
    expect(video.sounds).toContainEqual([false, 1e-6])
    expect([video.muted, video.volume]).toEqual([false, 0])
  })

  it('is left alone until the user clicked in the page', () => {
    clicked = false
    const { video } = make()
    expect(video.sounds).toEqual([])
    clicked = true
    hide()
    expect(video.sounds).not.toEqual([])
  })

  it('is played again if the browser doesn\'t let it have sound', () => {
    const { video, silenced } = make(v => (v.strict = true))
    expect(silenced).toHaveBeenCalledOnce()
    expect([video.muted, video.volume]).toEqual([true, 1])
  })

  it('is left alone while paused, and if it has sound', () => {
    expect(make(v => (v.paused = true)).video.sounds).toEqual([])
    expect(make(v => (v.muted = false)).video.sounds).toEqual([])
  })
})
