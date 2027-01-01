import type { TabInfo } from './tabs'
import type { BindResponse } from '@/core/protocol'
import type { SyncEngine } from '@/core/sync/engine'
import type { Candidate, ParticipantRecord, PlaybackReport, VideoPlace } from '@/core/types'
import { AD_MAX_DURATION, likeness, matchesDuration, score } from '@/core/sync/candidates'
import { refinesUrl, urlKey } from '@/core/sync/url-key'
import { sendToFrame } from './tabs'

const RESCAN_MS = 5000
/** How long the video in a participant's place may take to load while others as long as it have, ms. */
const PLACE_WAIT_MS = 4000
/** A video asked to load that still hasn't is asked again after this, ms. */
const LOAD_AGAIN_MS = 15_000

/** A video a frame has. */
interface Found {
  tabId: number
  frameId: number
  candidate: Candidate
  place: VideoPlace
  /** How much it looks like the one looked for (`likeness`). */
  like: number
}

export interface BindingsHost {
  /** A participant was connected. */
  connected: () => void
  /** Something else the UI shows changed. */
  changed: () => void
  /** Ask a tab to report its videos again. */
  rescan: (tabId: number) => Promise<void>
}

/** What tells the candidate at `index` of its frame from others as long as it. */
export function placeOf(candidates: readonly Candidate[], index: number): VideoPlace {
  const { width, height, source } = candidates[index]
  return { index, width, height, source }
}

/** Which video in which tab and frame each participant is, and finding it again once it is gone. */
export class Bindings {
  private binding = new Set<string>()
  private rescanned = new Map<number, number>()
  /** Since when the videos that may be a participant's are not the one in its place. */
  private misplaced = new Map<string, number>()
  /** When videos were asked to load (`askToLoad`), by candidate id. */
  private asked = new Map<string, number>()
  /** When `tryBindAll` was last called. */
  lastAttempt = 0

  constructor(
    private readonly engine: SyncEngine,
    private readonly tabs: ReadonlyMap<number, TabInfo>,
    private readonly frames: ReadonlyMap<number, ReadonlyMap<number, Candidate[]>>,
    private readonly host: BindingsHost,
  ) {}

  /** Keeps what is to stay known of a video while it is disconnected: that it is protected, its length and its sound. */
  note(id: string, report: PlaybackReport): void {
    const p = this.engine.get(id)
    if (!p)
      return
    if (report.protected && !p.protected) {
      this.engine.update(id, { protected: true })
      this.host.changed()
    }
    // Added before it was loaded. Shorter ones may be an ad's.
    if (p.duration <= 0 && !report.interrupted && report.duration > AD_MAX_DURATION)
      this.engine.update(id, { duration: report.duration })
    const { volume, muted } = report
    if (p.sound?.volume !== volume || p.sound.muted !== muted) {
      this.engine.update(id, {
        sound: { volume, muted },
      })
    }
  }

  /** Whether a page with this key (`urlKey`) is the participant's. */
  isPageOf(p: ParticipantRecord, key: string): boolean {
    return key === p.urlKey || (key === p.aliasKey && p.duration !== 0)
  }

  /** The participant's page changed its address, but shows the same video: remember where else to find it. */
  noteAddress(id: string): void {
    const p = this.engine.get(id)
    const tab = p?.tabId != null
      ? this.tabs.get(p.tabId)
      : undefined
    if (!p || !tab)
      return
    const key = urlKey(tab.url)
    if (key !== p.urlKey && key !== p.aliasKey && refinesUrl(p.urlKey, key))
      this.engine.update(id, { aliasKey: key })
  }

  /**
   * Gives a video found again the sound it had, and returns the report it is with that. Before it is told to play:
   * muted, it may without a click. One its page muted stays so: unmuted, it might not.
   */
  private restoreSound(p: ParticipantRecord, frame: { tabId: number, frameId: number }, report: PlaybackReport): PlaybackReport {
    if (!p.sound)
      return report
    const volume = p.sound.volume
    const muted = p.sound.muted || report.muted
    if (volume === report.volume && muted === report.muted)
      return report
    void sendToFrame(frame.tabId, frame.frameId, {
      type: 'volume',
      participantId: p.id,
      volume,
      muted,
    })
    return { ...report, volume, muted }
  }

  isBoundTo(id: string, tabId: number, frameId: number): boolean {
    const p = this.engine.get(id)
    return !!p && p.tabId === tabId && p.frameId === frameId
  }

  /**
   * Accept messages from a content script that still holds a binding the background does not consider connected
   * (service worker restart, page restored from bfcache). Returns whether the participant is connected.
   */
  reattach(id: string, tabId: number, frameId: number, report: PlaybackReport | null): boolean {
    const p = this.engine.get(id)
    if (!p) {
      sendToFrame(tabId, frameId, { type: 'unbind', participantId: id })
      return false
    }
    if (this.engine.isConnected(id)) {
      const bound = this.isBoundTo(id, tabId, frameId)
      // Bound elsewhere meanwhile: this frame answered too late.
      if (!bound)
        sendToFrame(tabId, frameId, { type: 'unbind', participantId: id })
      return bound
    }
    const tab = this.tabs.get(tabId)
    // The frame that had it knows best whether it still does, whatever its page's address is by now.
    const home = p.tabId === tabId && p.frameId === frameId
    if (!tab || !(home || this.isPageOf(p, urlKey(tab.url))) || this.tabHostsOther(tabId, id)) {
      sendToFrame(tabId, frameId, { type: 'unbind', participantId: id })
      return false
    }
    this.engine.update(id, { tabId, frameId })
    this.engine.connect(id, report, { align: false })
    this.host.connected()
    return true
  }

  /** A frame is gone or has no binding (any more), although a participant is believed connected to it. */
  dropStaleBinding(tabId: number, frameId: number): void {
    for (const p of this.engine.participants) {
      if (this.isBoundTo(p.id, tabId, frameId) && this.engine.isConnected(p.id))
        this.disconnect(p.id)
    }
  }

  disconnect(id: string): void {
    this.engine.disconnect(id)
    this.host.changed()
    this.tryBindAll()
  }

  private tabHostsOther(tabId: number, id: string): boolean {
    return this.engine.participants.some(p => p.id !== id && p.tabId === tabId && this.engine.isConnected(p.id))
  }

  /** Try to (re)connect every disconnected participant to a matching video. */
  tryBindAll(): void {
    const now = Date.now()
    this.lastAttempt = now
    for (const p of this.engine.participants) {
      if (this.engine.isConnected(p.id) || this.binding.has(p.id))
        continue
      // Unknown frames (e.g. after a service worker restart): ask the tab to report its videos again.
      if (p.tabId !== null && !this.frames.has(p.tabId) && now - (this.rescanned.get(p.tabId) ?? 0) > RESCAN_MS) {
        this.rescanned.set(p.tabId, now)
        void this.host.rescan(p.tabId)
      }
      void this.tryBind(p)
    }
  }

  private bindableTabs(p: ParticipantRecord): number[] {
    const home = p.tabId !== null
      ? this.tabs.get(p.tabId)
      : undefined
    if (p.tabId !== null && home && this.isPageOf(p, urlKey(home.url)))
      return [p.tabId]
    const result: number[] = []
    for (const [tabId, info] of this.tabs) {
      if (this.isPageOf(p, urlKey(info.url)) && !this.tabHostsOther(tabId, p.id))
        result.push(tabId)
    }
    return result
  }

  private async tryBind(p: ParticipantRecord): Promise<void> {
    this.binding.add(p.id)
    try {
      const unloaded: Found[] = []
      for (const tabId of this.bindableTabs(p)) {
        const options: Found[] = []
        /** What the videos that haven't loaded yet look like at best. */
        let pending = 0
        for (const [frameId, candidates] of this.frames.get(tabId) ?? []) {
          candidates.forEach((candidate, index) => {
            const like = likeness(candidate, index, p.place)
            const found = {
              tabId,
              frameId,
              candidate,
              place: placeOf(candidates, index),
              like,
            }
            if (candidate.unloaded)
              unloaded.push(found)
            if (candidate.readyState < 1)
              pending = Math.max(pending, like)
            else if (!candidate.ad && !candidate.loadingFirstFrame && matchesDuration(candidate.duration, p.duration))
              options.push(found)
          })
        }
        options.sort((a, b) => b.like - a.like || score(b.candidate) - score(a.candidate))
        // Videos of a page load one after another: not the first one as long as it, if another may be in its place.
        if (options.length && options[0].like < pending) {
          const since = this.misplaced.get(p.id) ?? Date.now()
          this.misplaced.set(p.id, since)
          if (Date.now() - since < PLACE_WAIT_MS)
            continue
        }
        for (const { frameId, candidate, place } of options) {
          const response = (await sendToFrame(tabId, frameId, {
            type: 'bind',
            participantId: p.id,
            candidateId: candidate.id,
          })) as BindResponse | undefined
          if (!this.engine.get(p.id) || this.engine.isConnected(p.id))
            return
          if (!response?.ok)
            continue
          const report = this.restoreSound(p, { tabId, frameId }, response.report)
          const tab = this.tabs.get(tabId)
          this.engine.update(p.id, {
            tabId,
            frameId,
            candidateId: candidate.id,
            place,
            url: tab?.url ?? p.url,
            title: tab?.title || p.title,
            favIconUrl: tab?.favIconUrl ?? p.favIconUrl,
          })
          this.engine.connect(p.id, report)
          this.misplaced.delete(p.id)
          this.note(p.id, report)
          this.host.connected()
          return
        }
      }
      this.askToLoad(unloaded)
    }
    finally {
      this.binding.delete(p.id)
    }
  }

  /**
   * Pages may leave loading their videos until they are played (`preload="none"`): which of them is the one looked for
   * only shows once they are loaded. The likeliest is, then the next one if it wasn't.
   */
  private askToLoad(videos: Found[]): void {
    const now = Date.now()
    for (const [id, at] of this.asked) {
      if (now - at > LOAD_AGAIN_MS)
        this.asked.delete(id)
    }
    // Its place alone says little while its length isn't known: its size or file must fit too.
    const sure = ({ like }: Found) => like >= 3
      ? like
      : 0
    const [next] = videos
      .filter(v => !this.asked.has(v.candidate.id))
      .sort((a, b) => sure(b) - sure(a) || score(b.candidate) - score(a.candidate))
    if (!next)
      return
    this.asked.set(next.candidate.id, now)
    void sendToFrame(next.tabId, next.frameId, { type: 'load', candidateId: next.candidate.id })
  }
}
