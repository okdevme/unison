import type { TabInfo } from '@/background/tabs'
import type { BackgroundMessage } from '@/core/protocol'
import type { Candidate, PlaybackReport } from '@/core/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Bindings, placeOf } from '@/background/bindings'
import { emptySession, SyncEngine } from '@/core/sync/engine'

const PAGE = 'https://example.com/details/x'
const sent: BackgroundMessage[] = []

vi.mock('@/background/tabs', () => ({
  sendToFrame: async (_tab: number, _frame: number, message: BackgroundMessage) => {
    sent.push(message)
    return {
      ok: true,
      report: report(),
    }
  },
}))

function report(over: Partial<PlaybackReport> = {}): PlaybackReport {
  return {
    at: Date.now(),
    time: 0,
    paused: true,
    rate: 1,
    readyState: 4,
    seeking: false,
    waiting: false,
    duration: 600,
    interrupted: false,
    blocked: false,
    ended: false,
    rateLocked: false,
    volume: 1,
    muted: false,
    protected: false,
    ...over,
  }
}

function candidate(id: string, over: Partial<Candidate> = {}): Candidate {
  return {
    id,
    width: 640,
    height: 360,
    visible: true,
    duration: 600,
    currentTime: 0,
    paused: true,
    readyState: 4,
    ...over,
  }
}

/** A main video in tab 1, disconnected, and what its tab reports. */
function make(candidates: Candidate[], { url = PAGE, duration = 600 } = {}) {
  sent.length = 0
  const engine = new SyncEngine(emptySession(0), {
    now: () => Date.now(),
    apply: () => {},
    changed: () => {},
  })
  engine.setAnchor({
    id: 'a',
    tabId: 1,
    frameId: 0,
    candidateId: 'old',
    urlKey: PAGE,
    url: PAGE,
    title: 'a',
    duration,
  }, { time: 0, paused: true })
  const tabs = new Map<number, TabInfo>([
    [
      1,
      { url, title: 'a' },
    ],
  ])
  const frames = new Map([
    [
      1,
      new Map([
        [0, candidates],
      ]),
    ],
  ])
  const bindings = new Bindings(engine, tabs, frames, {
    connected: () => {},
    changed: () => {},
    rescan: async () => {},
  })
  const bound = async () => {
    bindings.tryBindAll()
    await vi.waitFor(() => {})
    const bind = sent.findLast(m => m.type === 'bind')
    return bind?.type === 'bind'
      ? bind.candidateId
      : null
  }
  return { engine, tabs, bindings, bound }
}

describe('finding a video again', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('takes the one that was there, of several as long as it', async () => {
    const videos = [
      candidate('first'),
      candidate('second', { width: 480, height: 270 }),
    ]
    const { engine, bound } = make(videos)
    engine.update('a', {
      place: placeOf(videos, 1),
    })
    expect(await bound()).toBe('second')
  })

  it('waits a while for the one that was there to load', async () => {
    vi.useFakeTimers()
    const videos = [
      candidate('first'),
      candidate('second', { readyState: 0, duration: 0 }),
    ]
    const { engine, bound } = make(videos)
    engine.update('a', {
      place: placeOf(videos, 1),
    })
    expect(await bound()).toBeNull()
    vi.advanceTimersByTime(4500)
    expect(await bound()).toBe('first')
  })

  it('waits for the first frame of the one that was there, whatever else has loaded', async () => {
    const videos = [
      candidate('first'),
      candidate('second', { readyState: 1, loadingFirstFrame: true }),
    ]
    const { engine, bound } = make(videos)
    engine.update('a', {
      place: placeOf(videos, 1),
    })
    expect(await bound()).toBeNull()
    videos[1] = candidate('second')
    expect(await bound()).toBe('second')
  })

  it('has the one that was there loaded first, of several its page leaves unloaded', async () => {
    const lazy = { readyState: 0, duration: 0, unloaded: true }
    const videos = [
      candidate('first', lazy),
      candidate('second', { ...lazy, width: 480, height: 270 }),
      candidate('third', lazy),
    ]
    const loads = () => sent.flatMap(m => m.type === 'load'
      ? [m.candidateId]
      : [])
    const { engine, bound } = make(videos)
    engine.update('a', {
      place: placeOf(videos, 1),
    })
    expect(await bound()).toBeNull()
    expect(loads()).toEqual(['second'])
    // Also while another one as long as it has loaded already.
    videos[0] = candidate('first')
    const again = make(videos)
    again.engine.update('a', {
      place: placeOf(videos, 1),
    })
    expect(await again.bound()).toBeNull()
    expect(loads()).toEqual(['second'])
  })

  it('takes no ad for it', async () => {
    const { bound } = make([
      candidate('ad', { duration: 15, ad: true }),
    ], { duration: 0 })
    expect(await bound()).toBeNull()
  })

  it('finds it at the address its page went on to, too', async () => {
    const { engine, tabs, bindings, bound } = make([
      candidate('c'),
    ])
    tabs.set(1, { url: `${PAGE}/file.avi`, title: 'a' })
    expect(await bound()).toBeNull()
    bindings.noteAddress('a')
    expect(engine.get('a')!.aliasKey).toBe(`${PAGE}/file.avi`)
    expect(await bound()).toBe('c')
  })

  it('doesn\'t take another page the video went on playing in for its own', () => {
    const { engine, tabs, bindings } = make([
      candidate('c'),
    ])
    tabs.set(1, { url: 'https://example.com/', title: 'Home' })
    bindings.noteAddress('a')
    expect(engine.get('a')!.aliasKey).toBeUndefined()
  })

  it('learns the length of a video added before it was loaded, unless an ad\'s', () => {
    const { engine, bindings } = make([], { duration: 0 })
    bindings.note('a', report({ duration: 15 }))
    bindings.note('a', report({ duration: 900, interrupted: true }))
    expect(engine.get('a')!.duration).toBe(0)
    bindings.note('a', report({ duration: 900 }))
    expect(engine.get('a')!.duration).toBe(900)
  })
})
