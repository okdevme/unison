import type { UiClient } from '@/background/clients'
import type { BackgroundMessage, FrameVideos, UiMessage, ViewState } from '@/core/protocol'
import type { Candidate, PlaybackReport } from '@/core/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { Hub } from '@/background/hub'
import { emptySession } from '@/core/sync/engine'
import { fakePort } from '../helpers/ports'

const TAB = {
  id: 1,
  windowId: 1,
  url: 'https://example.com/watch',
  title: 'Watch',
  active: true,
}

function candidate(id: string, patch: Partial<Candidate> = {}): Candidate {
  return {
    id,
    width: 1280,
    height: 720,
    visible: true,
    duration: 3000,
    currentTime: 0,
    paused: true,
    readyState: 4,
    ...patch,
  }
}

function unloaded(id: string, patch: Partial<Candidate> = {}) {
  return candidate(id, {
    duration: 0,
    readyState: 0,
    unloaded: true,
    ...patch,
  })
}

function report(patch: Partial<PlaybackReport> = {}): PlaybackReport {
  return {
    at: Date.now(),
    time: 0,
    paused: true,
    rate: 1,
    readyState: 4,
    seeking: false,
    waiting: false,
    duration: 3000,
    interrupted: false,
    blocked: false,
    ended: false,
    rateLocked: false,
    volume: 1,
    muted: false,
    protected: false,
    ...patch,
  }
}

type Answer = (message: BackgroundMessage) => unknown
const GONE = () => Promise.reject(new Error('Receiving end does not exist'))

describe('videos of frames', () => {
  let hub: Hub
  /** What the content script of each frame answers. */
  let answers: Map<number, Answer>
  let sent: [number | undefined, BackgroundMessage][]

  /** A frame with videos; `tell` again as they change. */
  function frame(frameId: number, videos: Candidate[], answer: Answer = message => (message.type === 'bind'
    ? {
        ok: true,
        report: report(),
      }
    : { ok: true })) {
    answers.set(frameId, answer)
    const { port, onMessage, onDisconnect } = fakePort({ tab: TAB, frameId })
    hub.onFrameConnect(port)
    const tell = (candidates: Candidate[], bound: FrameVideos['bound'] = null) => onMessage.emit({ candidates, bound })
    tell(videos)
    return {
      tell,
      close: () => onDisconnect.emit(port),
    }
  }

  const settle = () => vi.advanceTimersByTimeAsync(60)
  const sentTo = (frameId: number, type: BackgroundMessage['type']) => sent.filter(([f, m]) => f === frameId && m.type === type).map(([, m]) => m)
  const main = () => hub.engine.anchor!
  const connected = () => hub.engine.isConnected(main().id)

  /** The panel over the tab: what it shows, and what is clicked in it. */
  async function panel() {
    const states: ViewState[] = []
    const { port, onMessage } = fakePort()
    Object.assign(port, {
      postMessage: (m: { type: string, state: ViewState }) => m.type === 'state' && states.push(m.state),
    })
    hub.onUiConnect(port as UiClient['port'])
    const send = (message: UiMessage) => {
      onMessage.emit(message)
      return settle()
    }
    await send({ type: 'subscribe', windowId: 1 })
    return {
      send,
      rows: () => states.at(-1)!.activeTab!.candidates.map(c => `${c.frameId}:${c.candidateId}`),
    }
  }

  const add = async (frameId: number, candidateId: string) => {
    const ui = await panel()
    await ui.send({
      type: 'add',
      tabId: 1,
      frameId,
      candidateId,
    })
    return ui
  }

  beforeEach(() => {
    vi.useFakeTimers()
    answers = new Map()
    sent = []
    Object.assign(browser.tabs, {
      get: async () => TAB,
      query: async () => [TAB],
      sendMessage: async (_tab: number, message: BackgroundMessage, options?: { frameId: number }) => {
        sent.push([options?.frameId, message])
        if (!options)
          return { ok: true }
        return (answers.get(options.frameId) ?? GONE)(message)
      },
    })
    hub = new Hub(emptySession(Date.now()))
  })
  afterEach(() => {
    hub.engine.reset()
    vi.useRealTimers()
  })

  it('go with the frame, however it goes', async () => {
    const old = frame(5, [
      candidate('old'),
    ])
    const ui = await panel()
    expect(ui.rows()).toEqual(['5:old'])
    // Reloaded: the new frame may be there before the old one's port is seen closed.
    frame(10, [
      candidate('new'),
    ])
    old.close()
    await settle()
    expect(ui.rows()).toEqual(['10:new'])
  })

  it('stay with a frame that reloaded before its old port was seen closed', async () => {
    const old = frame(0, [
      candidate('old'),
    ])
    const ui = await add(0, 'old')
    expect(connected()).toBe(true)
    frame(0, [
      candidate('new'),
    ])
    await settle()
    old.close()
    await settle()
    expect(ui.rows()).toEqual(['0:new'])
    expect(connected()).toBe(true)
    expect(main().candidateId).toBe('new')
  })

  it('are dropped once adding one finds it gone, and asked for again', async () => {
    frame(5, [
      candidate('ghost'),
    ], GONE)
    frame(10, [
      candidate('there'),
    ])
    sent.length = 0
    const ui = await add(5, 'ghost')
    expect(hub.engine.participants).toHaveLength(0)
    expect(ui.rows()).toEqual(['10:there'])
    expect(sent.filter(([, m]) => m.type === 'rescan').length).toBeGreaterThan(1)
  })

  it('bind the video again after a reload', async () => {
    const old = frame(5, [
      candidate('old'),
    ])
    await add(5, 'old')
    old.close()
    expect(connected()).toBe(false)
    frame(10, [
      candidate('new'),
    ])
    await settle()
    expect(connected()).toBe(true)
    expect(main()).toMatchObject({ frameId: 10, candidateId: 'new' })
  })

  it('have their sound again after a reload, before they play', async () => {
    const old = frame(5, [
      candidate('old'),
    ], message => (message.type === 'bind'
      ? {
          ok: true,
          report: report({ volume: 0.2, muted: true }),
        }
      : { ok: true }))
    await add(5, 'old')
    old.close()
    // Its page starts over.
    frame(10, [
      candidate('new'),
    ], message => (message.type === 'bind'
      ? {
          ok: true,
          report: report({ volume: 0.51 }),
        }
      : { ok: true }))
    await settle()
    expect(sentTo(10, 'volume')).toEqual([
      expect.objectContaining({ participantId: main().id, volume: 0.2, muted: true }),
    ])
    const order = sent.filter(([f]) => f === 10).map(([, m]) => m.type)
    expect(order.indexOf('volume')).toBeLessThan(order.indexOf('apply'))
    expect(hub.engine.lastReport(main().id)).toMatchObject({ volume: 0.2, muted: true })
  })

  it('stay muted if their page starts them so', async () => {
    const old = frame(5, [
      candidate('old'),
    ])
    await add(5, 'old')
    old.close()
    frame(10, [
      candidate('new'),
    ], message => (message.type === 'bind'
      ? {
          ok: true,
          report: report({ muted: true }),
        }
      : { ok: true }))
    await settle()
    expect(connected()).toBe(true)
    expect(sentTo(10, 'volume')).toEqual([])
  })

  it('are loaded to find the video among them, the likeliest first', async () => {
    const old = frame(5, [
      candidate('old'),
    ])
    await add(5, 'old')
    old.close()
    const page = frame(10, [
      unloaded('preview', { width: 320, height: 180 }),
      unloaded('new'),
    ])
    await settle()
    expect(connected()).toBe(false)
    expect(sentTo(10, 'load')).toEqual([
      { type: 'load', candidateId: 'new' },
    ])
    // Another video: the next one is loaded, and none twice.
    page.tell([
      unloaded('preview', { width: 320, height: 180 }),
      candidate('new', { duration: 100 }),
    ])
    page.tell([
      unloaded('preview', { width: 320, height: 180 }),
      candidate('new', { duration: 100, paused: false }),
    ])
    await settle()
    expect(sentTo(10, 'load').slice(1)).toEqual([
      { type: 'load', candidateId: 'preview' },
    ])
    page.tell([
      candidate('preview', { width: 320, height: 180 }),
      candidate('new', { duration: 100 }),
    ])
    await settle()
    expect(main()).toMatchObject({ frameId: 10, candidateId: 'preview' })
  })

  it('are asked to load again when they still haven\'t after a while', async () => {
    const old = frame(5, [
      candidate('old'),
    ])
    await add(5, 'old')
    old.close()
    frame(10, [
      unloaded('new'),
    ])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sentTo(10, 'load')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sentTo(10, 'load')).toHaveLength(2)
  })

  it('are told apart by the length learned once loaded', async () => {
    const old = frame(5, [
      unloaded('old'),
    ], m => (m.type === 'bind'
      ? {
          ok: true,
          report: report({ duration: 0, readyState: 0 }),
        }
      : { ok: true }))
    await add(5, 'old')
    expect(main().duration).toBe(0)
    const sender = { tab: TAB, frameId: 5 } as Parameters<Hub['onContentMessage']>[1]
    // Something short may be an ad shown first.
    hub.onContentMessage({
      type: 'report',
      participantId: main().id,
      report: report({ duration: 30 }),
    }, sender)
    expect(main().duration).toBe(0)
    hub.onContentMessage({
      type: 'report',
      participantId: main().id,
      report: report(),
    }, sender)
    expect(main().duration).toBe(3000)
    old.close()
    frame(10, [
      candidate('other', { duration: 100 }),
    ])
    await settle()
    expect(connected()).toBe(false)
  })

  it('are bound again although a frame never answered', async () => {
    const old = frame(5, [
      candidate('old'),
    ])
    await add(5, 'old')
    old.close()
    const hung = frame(6, [
      candidate('hung'),
    ], () => new Promise(() => {}))
    await settle()
    hung.close()
    frame(10, [
      candidate('new'),
    ])
    await settle()
    expect(connected()).toBe(false)
    await vi.advanceTimersByTimeAsync(8000)
    expect(main()).toMatchObject({ frameId: 10, candidateId: 'new' })
    expect(connected()).toBe(true)
  })

  it('let go of a video bound elsewhere meanwhile', async () => {
    frame(5, [
      candidate('here'),
    ])
    await add(5, 'here')
    frame(6, []).tell([
      candidate('late'),
    ], { participantId: main().id, candidateId: 'late' })
    expect(main().frameId).toBe(5)
    expect(sentTo(6, 'unbind')).toEqual([
      { type: 'unbind', participantId: main().id },
    ])
  })
})
