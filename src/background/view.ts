import type { TabInfo } from './tabs'
import type { ActiveTabView, CandidateView, PlayerView, ViewState } from '@/core/protocol'
import type { SyncEngine } from '@/core/sync/engine'
import type { Candidate } from '@/core/types'
import { browser } from 'wxt/browser'
import { sortCandidates } from '@/core/sync/candidates'

export interface ViewSource {
  engine: SyncEngine
  tabs: ReadonlyMap<number, TabInfo>
  frames: ReadonlyMap<number, ReadonlyMap<number, Candidate[]>>
  /** The active tab of the UI's window. */
  activeTabId: number | undefined
  /** Participant hovered in some UI. */
  hovered: string | null
  player: PlayerView | null
}

/** What the UI shows right now. */
export function viewState({ engine, tabs, frames, activeTabId: tabId, hovered, player }: ViewSource): ViewState {
  const now = Date.now()
  const participants = engine.snapshot().map(({ record, status, time, duration }) => {
    const last = status !== 'disconnected'
      ? engine.lastReport(record.id)
      : null
    return {
      id: record.id,
      role: record.role,
      title: record.title,
      url: record.url,
      urlKey: record.urlKey,
      favIconUrl: record.favIconUrl,
      tabId: record.tabId,
      frameId: record.frameId,
      status,
      playing: last?.paused === false,
      offset: record.offset,
      time,
      duration: duration ?? (record.duration > 0
        ? record.duration
        : null),
      volume: last?.volume ?? null,
      muted: last?.muted ?? false,
      protected: !!record.protected || !!last?.protected,
    }
  })

  let activeTab: ActiveTabView | null = null
  if (tabId !== undefined) {
    const tab = tabs.get(tabId)
    const url = tab?.url ?? ''
    const host = engine.participants.find(p => p.tabId === tabId)
    const candidates: CandidateView[] = []
    for (const [frameId, list] of frames.get(tabId) ?? []) {
      for (const c of list) {
        candidates.push({
          ...c,
          tabId,
          frameId,
          candidateId: c.id,
        })
      }
    }
    activeTab = {
      tabId,
      title: tab?.title ?? '',
      kind: url === browser.runtime.getURL('/player.html')
        ? 'player'
        : url.startsWith(browser.runtime.getURL('/'))
          ? 'extension'
          : 'candidate',
      favIconUrl: tab?.favIconUrl,
      participantId: host?.id ?? null,
      candidates: sortCandidates(candidates),
      restricted: !!url && !/^(?:https?|file):/.test(url),
    }
  }
  return {
    phase: engine.phase,
    timeline: engine.timelineAt(now),
    waiting: engine.waiting,
    rate: engine.clock.rate,
    finished: engine.phase === 'paused' && engine.finished,
    participants,
    activeTab,
    highlighted: hovered && engine.get(hovered)
      ? hovered
      : null,
    player,
  }
}
