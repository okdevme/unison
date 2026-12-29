import type { ViewSource } from '@/background/view'
import type { Candidate, ParticipantRecord, PlaybackReport } from '@/core/types'
import { describe, expect, it } from 'vitest'
import { browser } from 'wxt/browser'
import { viewState } from '@/background/view'
import { emptySession, SyncEngine } from '@/core/sync/engine'

const URL = 'https://example.com/watch'

function record(id: string, tabId: number): Omit<ParticipantRecord, 'role' | 'offset'> {
  return {
    id,
    tabId,
    frameId: 0,
    candidateId: 'c',
    urlKey: id,
    url: URL,
    title: id,
    duration: 600,
  }
}

function report(patch: Partial<PlaybackReport> = {}): PlaybackReport {
  return {
    at: Date.now(),
    time: 10,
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
    volume: 0.5,
    muted: false,
    protected: false,
    ...patch,
  }
}

function candidate(id: string, patch: Partial<Candidate> = {}): Candidate {
  return {
    id,
    width: 640,
    height: 360,
    visible: true,
    duration: 100,
    currentTime: 0,
    paused: true,
    readyState: 4,
    ...patch,
  }
}

function source(patch: Partial<ViewSource> = {}): ViewSource {
  const engine = new SyncEngine(emptySession(Date.now()), {
    now: Date.now,
    apply: () => {},
    changed: () => {},
  })
  engine.setAnchor(record('a', 1), { time: 10, paused: true })
  return {
    engine,
    tabs: new Map(),
    frames: new Map(),
    activeTabId: undefined,
    hovered: null,
    player: null,
    ...patch,
  }
}

describe('viewState', () => {
  it('tells what a connected video reports', () => {
    const s = source()
    s.engine.connect('a', report({ volume: 0.3, muted: true }), { align: false })
    const [a] = viewState(s).participants
    expect(a).toMatchObject({
      status: 'synced',
      playing: false,
      volume: 0.3,
      muted: true,
      protected: false,
    })
  })

  it('keeps a disconnected video known as protected, with the duration it had and no sound', () => {
    const s = source()
    s.engine.update('a', { protected: true })
    const [a] = viewState(s).participants
    expect(a).toMatchObject({
      status: 'disconnected',
      protected: true,
      duration: 600,
      volume: null,
    })
  })

  it('lists the videos of all frames of the active tab, the best one first', () => {
    const view = viewState(source({
      activeTabId: 2,
      tabs: new Map([
        [
          2,
          { url: URL, title: 'Watch' },
        ],
      ]),
      frames: new Map([
        [
          2,
          new Map([
            [
              0,
              [
                candidate('small'),
              ],
            ],
            [
              7,
              [
                candidate('playing', { paused: false }),
              ],
            ],
          ]),
        ],
      ]),
    }))
    expect(view.activeTab).toMatchObject({
      tabId: 2,
      title: 'Watch',
      kind: 'candidate',
      participantId: null,
      restricted: false,
    })
    expect(view.activeTab?.candidates.map(c => [c.frameId, c.candidateId])).toEqual([
      [7, 'playing'],
      [0, 'small'],
    ])
  })

  it('names the video of Unison in the active tab', () => {
    const view = viewState(source({
      activeTabId: 1,
      tabs: new Map([
        [
          1,
          { url: URL, title: '' },
        ],
      ]),
    }))
    expect(view.activeTab?.participantId).toBe('a')
  })

  it('tells the player, other pages of the extension and restricted pages apart', () => {
    const tab = (url: string) => viewState(source({
      activeTabId: 2,
      tabs: new Map([
        [
          2,
          { url, title: '' },
        ],
      ]),
    })).activeTab
    expect(tab(browser.runtime.getURL('/player.html'))?.kind).toBe('player')
    expect(tab(browser.runtime.getURL('/popup.html'))?.kind).toBe('extension')
    expect(tab('chrome://settings')).toMatchObject({ kind: 'candidate', restricted: true })
    expect(tab('file:///video.mp4')?.restricted).toBe(false)
  })

  it('has no active tab without a window, and highlights only videos still in Unison', () => {
    expect(viewState(source()).activeTab).toBeNull()
    expect(viewState(source({ hovered: 'a' })).highlighted).toBe('a')
    expect(viewState(source({ hovered: 'gone' })).highlighted).toBeNull()
  })
})
