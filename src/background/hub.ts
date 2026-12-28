import type { Browser } from 'wxt/browser'
import type {
  ActiveTabView,
  BackgroundMessage,
  BackgroundUiMessage,
  BindResponse,
  CandidateView,
  ContentMessage,
  PlayerHandoff,
  PlayerView,
  PollResponse,
  UiMessage,
  ViewState,
} from '@/core/protocol'
import type { ApplyCommand, Candidate, ParticipantRecord, PlaybackReport, SessionRecord } from '@/core/types'
import { browser } from 'wxt/browser'
import unisonIcon from '@/assets/icon.svg?raw'
import { composeIcon, pageTitle } from '@/core/page/tab-icon'
import { matchesDuration, score, sortCandidates } from '@/core/sync/candidates'
import { SyncEngine } from '@/core/sync/engine'
import { urlKey } from '@/core/sync/url-key'
import { OffsetMemory } from './offsets'
import { saveSession } from './storage'

const TICK_MS = 250
/** Poll a participant when its last report is older than this, ms. */
const POLL_AFTER_MS = 900
const POLL_AFTER_PAUSED_MS = 3000
const BIND_RETRY_MS = 2000
const PERSIST_PLAYING_MS = 2000
const RESCAN_MS = 5000
/** How long a tab is shown to make the browser decode its picture again, ms. */
const WAKE_MS = 600
/** How long a player closed for another one is given to hand over its state, ms. */
const HANDOFF_TIMEOUT_MS = 1000
/** A handover not taken by a new player within this is dropped, ms. */
const HANDOFF_TTL_MS = 60_000
const HANDOFF_KEY = 'unison:handoff'

interface TabInfo {
  url: string
  title: string
  favIconUrl?: string
}

interface UiClient {
  port: Browser.runtime.Port
  windowId: number | null
  /** Set for a Unison Player: the video it is embedded with, null in a tab of its own. */
  player?: { embedded: string | null }
  /** A player being closed for another one: it no longer counts. */
  closing?: boolean
  /** States are sent once subscribed: a player takes over what was handed over before its first state. */
  subscribed?: boolean
  /** Takes the player's answer to `handoff`. */
  handoff?: (state: PlayerHandoff | null) => void
}

interface StoredHandoff {
  state: PlayerHandoff
  at: number
}

type Sender = Browser.runtime.MessageSender

/** Background coordinator: owns the session, talks to content scripts and UI clients. */
export class Hub {
  readonly engine: SyncEngine
  /** Candidates per tab and frame. */
  private frames = new Map<number, Map<number, Candidate[]>>()
  private tabs = new Map<number, TabInfo>()
  private activeTabs = new Map<number, number>()
  private clients = new Set<UiClient>()
  private binding = new Set<string>()
  private polling = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private lastBindAttempt = 0
  private rescanned = new Map<number, number>()
  private lastPersist = 0
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private pushTimer: ReturnType<typeof setTimeout> | null = null
  /** Tabs titled and iconed as the Unison Player's, which is open in one of their pages; by the player's client. */
  private decorated = new Map<number, UiClient>()

  constructor(
    session: SessionRecord,
    private offsets = new OffsetMemory(),
  ) {
    this.engine = new SyncEngine(session, {
      now: () => Date.now(),
      apply: (p, command) => this.sendApply(p, command),
      changed: () => this.schedulePersist(),
    })
    this.updateTimer()
    this.tryBindAll()
  }

  // ---------------------------------------------------------------- content

  onContentMessage(message: ContentMessage, sender: Sender): void {
    const tabId = sender.tab?.id
    if (tabId === undefined)
      return
    const frameId = sender.frameId ?? 0
    if (sender.tab)
      this.rememberTab(sender.tab)

    switch (message.type) {
      case 'candidates': {
        let byFrame = this.frames.get(tabId)
        if (!byFrame)
          this.frames.set(tabId, (byFrame = new Map()))
        byFrame.set(frameId, message.candidates)
        if (message.bound)
          this.reattach(message.bound.participantId, tabId, frameId, null)
        else this.dropStaleBinding(tabId, frameId)
        this.tryBindAll()
        this.schedulePush()
        break
      }
      case 'report':
        if (this.reattach(message.participantId, tabId, frameId, message.report)) {
          this.noteProtected(message.participantId, message.report)
          const before = this.engine.lastReport(message.participantId)
          this.engine.onReport(message.participantId, message.report)
          // Periodic pushes only run during playback: show sound changes of a paused video too.
          if (before?.volume !== message.report.volume || before.muted !== message.report.muted)
            this.schedulePush()
        }
        break
      case 'event':
        if (this.reattach(message.participantId, tabId, frameId, message.report)) {
          this.noteProtected(message.participantId, message.report)
          this.engine.onEvent(message.participantId, message.event)
          this.engine.onReport(message.participantId, message.report)
          this.schedulePush()
        }
        break
      case 'unbound':
        if (this.isBoundTo(message.participantId, tabId, frameId))
          this.disconnect(message.participantId)
        break
      case 'bye':
        this.frames.get(tabId)?.delete(frameId)
        for (const p of this.engine.participants) {
          if (this.isBoundTo(p.id, tabId, frameId))
            this.disconnect(p.id)
        }
        this.schedulePush()
        break
    }
  }

  /** A protected video stays known as one while it is disconnected. */
  private noteProtected(id: string, report: PlaybackReport): void {
    const p = this.engine.get(id)
    if (p && report.protected && !p.protected) {
      this.engine.update(id, { protected: true })
      this.schedulePush()
    }
  }

  private isBoundTo(id: string, tabId: number, frameId: number): boolean {
    const p = this.engine.get(id)
    return !!p && p.tabId === tabId && p.frameId === frameId
  }

  /**
   * Accept messages from a content script that still holds a binding the background does not consider connected
   * (service worker restart, page restored from bfcache). Returns whether the participant is connected.
   */
  private reattach(id: string, tabId: number, frameId: number, report: PlaybackReport | null): boolean {
    const p = this.engine.get(id)
    if (!p) {
      this.sendToFrame(tabId, frameId, { type: 'unbind', participantId: id })
      return false
    }
    if (this.engine.isConnected(id))
      return this.isBoundTo(id, tabId, frameId)
    const tab = this.tabs.get(tabId)
    if (!tab || urlKey(tab.url) !== p.urlKey || this.tabHostsOther(tabId, id)) {
      this.sendToFrame(tabId, frameId, { type: 'unbind', participantId: id })
      return false
    }
    this.engine.update(id, { tabId, frameId })
    this.engine.connect(id, report, { align: false })
    this.updateTimer()
    this.schedulePush()
    return true
  }

  /** A frame reported no binding although a participant is believed connected to it (frame was reloaded). */
  private dropStaleBinding(tabId: number, frameId: number): void {
    for (const p of this.engine.participants) {
      if (this.isBoundTo(p.id, tabId, frameId) && this.engine.isConnected(p.id))
        this.disconnect(p.id)
    }
  }

  private disconnect(id: string): void {
    this.engine.disconnect(id)
    this.schedulePush()
    this.tryBindAll()
  }

  private tabHostsOther(tabId: number, id: string): boolean {
    return this.engine.participants.some(p => p.id !== id && p.tabId === tabId && this.engine.isConnected(p.id))
  }

  private sendToFrame(tabId: number, frameId: number, message: BackgroundMessage): Promise<unknown> {
    return browser.tabs.sendMessage(tabId, message, { frameId }).catch(() => undefined)
  }

  private sendApply(p: ParticipantRecord, command: ApplyCommand): void {
    if (p.tabId === null)
      return
    browser.tabs
      .sendMessage(p.tabId, { type: 'apply', participantId: p.id, command } satisfies BackgroundMessage, { frameId: p.frameId })
      .then((response) => {
        if (!(response as { ok?: boolean } | undefined)?.ok)
          this.disconnect(p.id)
      })
      .catch(() => this.disconnect(p.id))
  }

  private poll(p: ParticipantRecord): void {
    if (p.tabId === null || this.polling.has(p.id))
      return
    this.polling.add(p.id)
    browser.tabs
      .sendMessage(p.tabId, { type: 'poll', participantId: p.id } satisfies BackgroundMessage, { frameId: p.frameId })
      .then((response) => {
        const r = response as PollResponse | undefined
        if (r?.ok) {
          this.noteProtected(p.id, r.report)
          this.engine.onReport(p.id, r.report)
        }
        else {
          this.disconnect(p.id)
        }
      })
      .catch(() => this.disconnect(p.id))
      .finally(() => this.polling.delete(p.id))
  }

  // ---------------------------------------------------------------- binding

  /** Try to (re)connect every disconnected participant to a matching video. */
  tryBindAll(): void {
    const now = Date.now()
    this.lastBindAttempt = now
    for (const p of this.engine.participants) {
      if (this.engine.isConnected(p.id) || this.binding.has(p.id))
        continue
      // Unknown frames (e.g. after a service worker restart): ask the tab to report its videos again.
      if (p.tabId !== null && !this.frames.has(p.tabId) && now - (this.rescanned.get(p.tabId) ?? 0) > RESCAN_MS) {
        this.rescanned.set(p.tabId, now)
        void this.rescan(p.tabId)
      }
      void this.tryBind(p)
    }
  }

  private bindableTabs(p: ParticipantRecord): number[] {
    const home = p.tabId !== null
      ? this.tabs.get(p.tabId)
      : undefined
    if (p.tabId !== null && home && urlKey(home.url) === p.urlKey)
      return [p.tabId]
    const result: number[] = []
    for (const [tabId, info] of this.tabs) {
      if (urlKey(info.url) === p.urlKey && !this.tabHostsOther(tabId, p.id))
        result.push(tabId)
    }
    return result
  }

  private async tryBind(p: ParticipantRecord): Promise<void> {
    this.binding.add(p.id)
    try {
      for (const tabId of this.bindableTabs(p)) {
        const options: { frameId: number, candidate: Candidate }[] = []
        for (const [frameId, candidates] of this.frames.get(tabId) ?? []) {
          for (const candidate of candidates) {
            if (candidate.readyState >= 1 && !candidate.loadingFirstFrame && matchesDuration(candidate.duration, p.duration)) {
              options.push({ frameId, candidate })
            }
          }
        }
        options.sort((a, b) => score(b.candidate) - score(a.candidate))
        for (const { frameId, candidate } of options) {
          const response = (await this.sendToFrame(tabId, frameId, {
            type: 'bind',
            participantId: p.id,
            candidateId: candidate.id,
          })) as BindResponse | undefined
          if (!this.engine.get(p.id) || this.engine.isConnected(p.id))
            return
          if (!response?.ok)
            continue
          const tab = this.tabs.get(tabId)
          this.engine.update(p.id, {
            tabId,
            frameId,
            candidateId: candidate.id,
            url: tab?.url ?? p.url,
            title: tab?.title || p.title,
            favIconUrl: tab?.favIconUrl ?? p.favIconUrl,
          })
          this.engine.connect(p.id, response.report)
          this.noteProtected(p.id, response.report)
          this.updateTimer()
          this.schedulePush()
          return
        }
      }
    }
    finally {
      this.binding.delete(p.id)
    }
  }

  // ------------------------------------------------------------------- tabs

  rememberTab(tab: Browser.tabs.Tab): void {
    if (tab.id === undefined)
      return
    const prev = this.tabs.get(tab.id)
    // The player's title and favicon aren't the page's: cards show the page's.
    const decorated = this.decorated.has(tab.id)
    const info: TabInfo = {
      url: tab.url ?? prev?.url ?? '',
      title: tab.title !== undefined
        ? pageTitle(tab.title)
        : prev?.title ?? '',
      favIconUrl: decorated && prev
        ? prev.favIconUrl
        : tab.favIconUrl ?? prev?.favIconUrl,
    }
    this.tabs.set(tab.id, info)
    if (tab.active && tab.windowId !== undefined)
      this.activeTabs.set(tab.windowId, tab.id)
  }

  onTabUpdated(tabId: number, change: Browser.tabs.OnUpdatedInfo, tab: Browser.tabs.Tab): void {
    this.rememberTab(tab)
    if (change.url) {
      const key = urlKey(change.url)
      for (const p of this.engine.participants) {
        if (p.tabId !== tabId || p.urlKey === key)
          continue
        if (this.engine.isConnected(p.id)) {
          this.sendToFrame(tabId, p.frameId, { type: 'unbind', participantId: p.id })
          this.engine.disconnect(p.id)
        }
      }
      this.tryBindAll()
    }
    const info = this.tabs.get(tabId)
    if ((change.title || change.favIconUrl) && info) {
      for (const p of this.engine.participants) {
        if (p.tabId === tabId && this.engine.isConnected(p.id)) {
          this.engine.update(p.id, { title: info.title || p.title, favIconUrl: info.favIconUrl ?? p.favIconUrl })
        }
      }
    }
    this.schedulePush()
  }

  onTabRemoved(tabId: number, info: { isWindowClosing: boolean }): void {
    if (this.highlighted?.tabId === tabId)
      this.highlighted = null
    this.tabs.delete(tabId)
    this.frames.delete(tabId)
    for (const p of [...this.engine.participants]) {
      if (p.tabId !== tabId)
        continue
      if (info.isWindowClosing) {
        // Possibly the browser shutting down: keep the participant, it is restored with the session.
        this.engine.disconnect(p.id)
        this.engine.update(p.id, { tabId: null })
      }
      else {
        this.removeParticipant(p.id)
      }
    }
    this.schedulePush()
  }

  onTabReplaced(added: number, removed: number): void {
    const info = this.tabs.get(removed)
    if (info)
      this.tabs.set(added, info)
    this.tabs.delete(removed)
    this.frames.delete(removed)
    for (const p of this.engine.participants) {
      if (p.tabId === removed) {
        this.engine.update(p.id, { tabId: added })
        this.engine.disconnect(p.id)
      }
    }
    void this.rescan(added)
    this.tryBindAll()
  }

  onTabActivated(tabId: number, windowId: number): void {
    this.activeTabs.set(windowId, tabId)
    if (this.highlighted && this.highlighted.tabId !== tabId)
      this.clearHighlights()
    if (this.clients.size)
      void this.rescan(tabId)
    this.schedulePush()
  }

  async rescan(tabId: number): Promise<void> {
    try {
      const tab = await browser.tabs.get(tabId)
      this.rememberTab(tab)
      await browser.tabs.sendMessage(tabId, { type: 'rescan' } satisfies BackgroundMessage)
    }
    catch {
      // Tab without content script (restricted page, still loading).
    }
    this.schedulePush()
  }

  // --------------------------------------------------------------------- UI

  /** `early`: messages the port received before the hub was ready. */
  onUiConnect(port: Browser.runtime.Port, early: readonly unknown[] = []): void {
    const client: UiClient = { port, windowId: null }
    this.clients.add(client)
    port.onDisconnect.addListener(() => {
      this.clients.delete(client)
      client.handoff?.(null)
      this.undecorate(client)
      if (client.player)
        this.schedulePush()
      this.clearHighlights()
      // A popup closed while one of its cards was hovered.
      if (this.hovered?.client === client) {
        this.hovered = null
        this.schedulePush()
      }
    })
    port.onMessage.addListener(message => void this.onUiMessage(client, message as UiMessage))
    for (const message of early)
      void this.onUiMessage(client, message as UiMessage)
  }

  /** Show the tab of a video for a moment, so that the browser decodes its picture again, then the UI's tab. */
  private async wake(participantId: string, client: UiClient): Promise<void> {
    const p = this.engine.get(participantId)
    if (p?.tabId == null)
      return
    const target = await browser.tabs.get(p.tabId).catch(() => null)
    if (!target?.id)
      return
    const self = client.port.sender?.tab
    await browser.tabs.update(target.id, { active: true }).catch(() => {})
    if (target.windowId !== self?.windowId)
      await browser.windows.update(target.windowId, { focused: true }).catch(() => {})
    await new Promise(resolve => setTimeout(resolve, WAKE_MS))
    if (self?.id !== undefined) {
      await browser.tabs.update(self.id, { active: true }).catch(() => {})
      await browser.windows.update(self.windowId, { focused: true }).catch(() => {})
    }
  }

  // ----------------------------------------------------------------- player

  /** The open Unison Player; the newest one if there are several for a moment. */
  private get player(): UiClient | null {
    let found: UiClient | null = null
    for (const client of this.clients) {
      if (client.player && !client.closing && client.port.sender?.tab?.id !== undefined)
        found = client
    }
    return found
  }

  private playerView(): PlayerView | null {
    const client = this.player
    const tabId = client?.port.sender?.tab?.id
    return client?.player && tabId !== undefined
      ? { tabId, participantId: client.player.embedded }
      : null
  }

  private async focusTab(tabId: number): Promise<void> {
    const tab = await browser.tabs.update(tabId, { active: true }).catch(() => undefined)
    if (tab?.windowId !== undefined)
      await browser.windows.update(tab.windowId, { focused: true }).catch(() => {})
  }

  /** Ask a player for its state, kept for the player taking its place. */
  private async handOff(client: UiClient): Promise<void> {
    client.closing = true
    const state = await new Promise<PlayerHandoff | null>((resolve) => {
      const timer = setTimeout(resolve, HANDOFF_TIMEOUT_MS, null)
      client.handoff = (answer) => {
        clearTimeout(timer)
        resolve(answer)
      }
      try {
        client.port.postMessage({ type: 'handoff' } satisfies BackgroundUiMessage)
      }
      catch {
        resolve(null)
      }
    })
    client.handoff = undefined
    if (state) {
      const stored: StoredHandoff = {
        state,
        at: Date.now(),
      }
      // Kept across service worker restarts: the next player may come a while later.
      await browser.storage.session.set({ [HANDOFF_KEY]: stored }).catch(() => {})
    }
  }

  /** What the last closed player handed over, once. */
  private async takeHandoff(): Promise<PlayerHandoff | null> {
    const data = await browser.storage.session.get(HANDOFF_KEY).catch(() => ({} as Record<string, unknown>))
    const stored = data[HANDOFF_KEY] as StoredHandoff | undefined
    if (!stored)
      return null
    await browser.storage.session.remove(HANDOFF_KEY).catch(() => {})
    return Date.now() - stored.at < HANDOFF_TTL_MS
      ? stored.state
      : null
  }

  /** One player at a time: the others hand over their state and close. */
  private async closePlayers(except?: UiClient): Promise<void> {
    for (const client of [...this.clients]) {
      if (!client.player || client.closing || client === except)
        continue
      await this.handOff(client)
      const sender = client.port.sender
      const tabId = sender?.tab?.id
      if (tabId === undefined)
        continue
      if (client.player.embedded !== null)
        await this.sendToFrame(tabId, sender?.frameId ?? 0, { type: 'close-page-player' })
      else await browser.tabs.remove(tabId).catch(() => {})
    }
    this.schedulePush()
  }

  /** Open the Unison Player in a tab of its own, or bring it to the front. */
  private async openPlayerTab(): Promise<void> {
    const current = this.player
    const currentTab = current?.port.sender?.tab?.id
    if (current?.player?.embedded === null && currentTab !== undefined)
      return this.focusTab(currentTab)
    await this.closePlayers()
    const url = browser.runtime.getURL('/player.html')
    const tabs = await browser.tabs.query({})
    const open = tabs.find(tab => tab.url?.startsWith(url))
    if (open?.id !== undefined)
      await this.focusTab(open.id)
    else await browser.tabs.create({ url }).catch(() => {})
  }

  /**
   * Open the Unison Player in the page of a video, which shows the video itself in its slot: for videos whose picture
   * can't be mirrored, such as protected ones. The player's script is injected into the video's frame on demand.
   */
  private async openPagePlayer(participantId: string): Promise<void> {
    const current = this.player
    const currentTab = current?.port.sender?.tab?.id
    if (current?.player?.embedded === participantId && currentTab !== undefined)
      return this.focusTab(currentTab)
    const p = this.engine.get(participantId)
    if (p?.tabId == null || !this.engine.isConnected(p.id))
      return
    try {
      await browser.scripting.executeScript({
        target: {
          tabId: p.tabId,
          frameIds: [p.frameId],
        },
        files: ['/content-scripts/page-player.js'],
      })
    }
    catch {
      return
    }
    await this.closePlayers()
    await this.sendToFrame(p.tabId, p.frameId, { type: 'open-page-player', participantId: p.id })
    await this.focusTab(p.tabId)
  }

  /** The Unison Player opened in a page of a tab: the tab gets the player's title and favicon. */
  private async decorate(client: UiClient): Promise<void> {
    const tabId = client.port.sender?.tab?.id
    if (tabId === undefined || client.player?.embedded == null)
      return
    this.decorated.set(tabId, client)
    const favicon = await faviconData(this.tabs.get(tabId)?.favIconUrl ?? client.port.sender?.tab?.favIconUrl)
    if (this.decorated.get(tabId) === client) {
      await this.sendToFrame(tabId, 0, {
        type: 'decorate-tab',
        icon: composeIcon(unisonIcon, favicon),
      })
    }
  }

  /** The Unison Player closed: its tab gets the page's own title and favicon back. */
  private undecorate(client: UiClient): void {
    const tabId = client.port.sender?.tab?.id
    if (tabId === undefined || this.decorated.get(tabId) !== client)
      return
    this.decorated.delete(tabId)
    void this.sendToFrame(tabId, 0, { type: 'undecorate-tab' })
  }

  /** A Unison Player connected: it takes over from any other one, with what that one handed over. */
  private async onPlayerSubscribe(client: UiClient): Promise<void> {
    void this.decorate(client)
    await this.closePlayers(client)
    const state = await this.takeHandoff()
    if (state) {
      try {
        client.port.postMessage({ type: 'restore', state } satisfies BackgroundUiMessage)
      }
      catch {
        // Gone already.
      }
    }
  }

  private highlighted: { tabId: number, frameId: number } | null = null
  /** Participant hovered in some UI, highlighted in every UI. */
  private hovered: { participantId: string, client: UiClient } | null = null

  private clearHighlights(): void {
    if (!this.highlighted)
      return
    this.sendToFrame(this.highlighted.tabId, this.highlighted.frameId, { type: 'highlight', candidateId: null })
    this.highlighted = null
  }

  private async onUiMessage(client: UiClient, message: UiMessage): Promise<void> {
    switch (message.type) {
      case 'subscribe': {
        const windowId = message.windowId ?? client.port.sender?.tab?.windowId
        if (windowId === undefined)
          break
        client.windowId = windowId
        if (message.player) {
          client.player = message.player
          await this.onPlayerSubscribe(client)
        }
        client.subscribed = true
        const [tab] = await browser.tabs.query({ active: true, windowId })
        if (tab?.id !== undefined) {
          this.rememberTab(tab)
          this.activeTabs.set(windowId, tab.id)
          await this.rescan(tab.id)
        }
        this.push(client)
        break
      }
      case 'add':
        this.clearHighlights()
        await this.add(message.tabId, message.frameId, message.candidateId)
        break
      case 'remove':
        this.removeParticipant(message.participantId)
        break
      case 'reset':
        this.reset()
        break
      case 'set-offset':
        this.engine.setOffset(message.participantId, message.offset)
        break
      case 'clear-offset': {
        const p = this.engine.get(message.participantId)
        const anchor = this.engine.anchor
        this.engine.clearOffset(message.participantId)
        if (p && anchor)
          this.offsets.forget(anchor.urlKey, p.urlKey)
        break
      }
      case 'nudge':
        this.engine.nudge(message.participantId, message.delta)
        break
      case 'capture-offset':
        this.engine.captureOffset(message.participantId)
        break
      case 'highlight':
        this.clearHighlights()
        if (message.candidateId) {
          this.highlighted = { tabId: message.tabId, frameId: message.frameId }
          this.sendToFrame(message.tabId, message.frameId, { type: 'highlight', candidateId: message.candidateId })
        }
        break
      case 'hover': {
        this.clearHighlights()
        const p = message.participantId
          ? this.engine.get(message.participantId)
          : undefined
        this.hovered = p
          ? { participantId: p.id, client }
          : null
        if (p?.tabId != null && p.candidateId && this.engine.isConnected(p.id)) {
          this.highlighted = { tabId: p.tabId, frameId: p.frameId }
          this.sendToFrame(p.tabId, p.frameId, { type: 'highlight', candidateId: p.candidateId })
        }
        break
      }
      case 'focus': {
        const p = this.engine.get(message.participantId)
        if (p?.tabId != null)
          await this.focusTab(p.tabId)
        break
      }
      case 'wake':
        await this.wake(message.participantId, client)
        break
      case 'open-player':
        if (message.participantId === undefined)
          await this.openPlayerTab()
        else await this.openPagePlayer(message.participantId)
        break
      case 'player-state':
        client.handoff?.(message.state)
        break
      case 'reopen': {
        const p = this.engine.get(message.participantId)
        if (!p)
          break
        const tab = await browser.tabs.create({ url: p.url })
        if (tab.id !== undefined) {
          this.engine.update(p.id, { tabId: tab.id })
          this.rememberTab(tab)
        }
        break
      }
      case 'toggle': {
        const p = this.engine.get(message.participantId)
        if (p?.tabId != null && this.engine.isConnected(p.id))
          this.sendToFrame(p.tabId, p.frameId, { type: 'toggle', participantId: p.id })
        break
      }
      case 'set-paused':
        this.engine.setPaused(message.participantId, message.paused)
        break
      case 'set-volume': {
        const p = this.engine.get(message.participantId)
        if (p?.tabId != null && this.engine.isConnected(p.id)) {
          this.sendToFrame(p.tabId, p.frameId, {
            type: 'volume',
            participantId: p.id,
            volume: message.volume,
            muted: message.muted,
          })
        }
        break
      }
      case 'play':
        this.engine.play()
        break
      case 'pause':
        this.engine.pause()
        break
      case 'seek':
        this.engine.seek(message.time)
        break
      case 'set-rate':
        this.engine.setRate(message.rate)
        break
    }
    this.updateTimer()
    this.schedulePush()
  }

  private async add(tabId: number, frameId: number, candidateId: string): Promise<void> {
    const candidate = this.frames.get(tabId)?.get(frameId)?.find(c => c.id === candidateId)
    if (!candidate)
      return
    if (this.engine.participants.some(p => p.tabId === tabId))
      return
    this.rememberTab(await browser.tabs.get(tabId))
    const tab = this.tabs.get(tabId)!
    const id = crypto.randomUUID()
    const response = (await this.sendToFrame(tabId, frameId, { type: 'bind', participantId: id, candidateId })) as
      | BindResponse
      | undefined
    if (!response?.ok)
      return
    const record = {
      id,
      tabId,
      frameId,
      candidateId,
      urlKey: urlKey(tab.url),
      url: tab.url,
      title: tab.title,
      favIconUrl: tab.favIconUrl,
      duration: candidate.duration,
      protected: response.report.protected || undefined,
    }
    if (!this.engine.anchor) {
      this.engine.setAnchor(record, { time: response.report.time, paused: response.report.paused })
      this.engine.connect(id, response.report, { align: false })
    }
    else {
      const follower = this.engine.addFollower(record, this.offsets.get(this.engine.anchor.urlKey, record.urlKey))
      this.engine.connect(id, response.report, { align: follower.offset !== null })
    }
  }

  private removeParticipant(id: string): void {
    this.offsets.remember(this.engine.participants)
    for (const p of this.engine.remove(id)) this.unbind(p)
    this.updateTimer()
    this.schedulePush()
  }

  private reset(): void {
    this.offsets.remember(this.engine.participants)
    for (const p of this.engine.reset()) this.unbind(p)
    this.updateTimer()
    this.schedulePush()
  }

  private unbind(p: ParticipantRecord): void {
    // A removed card gets no mouseleave.
    if (this.hovered?.participantId === p.id) {
      this.hovered = null
      this.clearHighlights()
    }
    if (p.tabId !== null)
      this.sendToFrame(p.tabId, p.frameId, { type: 'unbind', participantId: p.id })
  }

  private view(windowId: number | null): ViewState {
    const engine = this.engine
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
    const tabId = windowId !== null
      ? this.activeTabs.get(windowId)
      : undefined
    if (tabId !== undefined) {
      const tab = this.tabs.get(tabId)
      const url = tab?.url ?? ''
      const host = engine.participants.find(p => p.tabId === tabId)
      const candidates: CandidateView[] = []
      for (const [frameId, list] of this.frames.get(tabId) ?? []) {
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
    const hovered = this.hovered?.participantId
    return {
      phase: engine.phase,
      timeline: engine.timelineAt(now),
      rate: engine.clock.rate,
      finished: engine.phase === 'paused' && engine.finished,
      participants,
      activeTab,
      highlighted: hovered && engine.get(hovered)
        ? hovered
        : null,
      player: this.playerView(),
    }
  }

  private push(client: UiClient): void {
    if (!client.subscribed)
      return
    const message: BackgroundUiMessage = {
      type: 'state',
      state: this.view(client.windowId),
    }
    try {
      client.port.postMessage(message)
    }
    catch {
      this.clients.delete(client)
    }
  }

  schedulePush(): void {
    if (!this.clients.size || this.pushTimer)
      return
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null
      for (const client of this.clients) this.push(client)
    }, 50)
  }

  // ------------------------------------------------------------ persistence

  private schedulePersist(): void {
    if (this.persistTimer)
      return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persistNow()
    }, 300)
  }

  private persistNow(): void {
    this.lastPersist = Date.now()
    void saveSession(this.engine.session)
    this.offsets.remember(this.engine.participants)
  }

  // ------------------------------------------------------------------- tick

  private updateTimer(): void {
    const needed = this.engine.participants.length > 0
    if (needed && !this.timer) {
      this.timer = setInterval(() => this.tick(), TICK_MS)
    }
    else if (!needed && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private tick(): void {
    const now = Date.now()
    this.engine.tick()
    const pollAfter = this.engine.phase === 'paused'
      ? POLL_AFTER_PAUSED_MS
      : POLL_AFTER_MS
    for (const p of this.engine.participants) {
      if (!this.engine.isConnected(p.id))
        continue
      const last = this.engine.lastReport(p.id)
      if (!last || now - last.at > pollAfter)
        this.poll(p)
    }
    if (now - this.lastBindAttempt > BIND_RETRY_MS)
      this.tryBindAll()
    if (this.engine.phase === 'playing' && now - this.lastPersist > PERSIST_PLAYING_MS)
      this.persistNow()
    if (this.clients.size) {
      for (const client of this.clients) this.push(client)
    }
    this.updateTimer()
  }
}

/** The page's favicon as a `data:` URL, for the tab's favicon to show it; null if there is none or it can't be read. */
async function faviconData(url: string | undefined): Promise<string | null> {
  if (!url)
    return null
  if (url.startsWith('data:'))
    return url
  if (!/^https?:/.test(url))
    return null
  try {
    const response = await fetch(url)
    if (!response.ok)
      return null
    const blob = await response.blob()
    // Icons are often served without a type: the image decoder tells them apart anyway.
    const type = blob.type || 'image/x-icon'
    if (!type.startsWith('image/'))
      return null
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:${type};base64,${btoa(binary)}`
  }
  catch {
    return null
  }
}
