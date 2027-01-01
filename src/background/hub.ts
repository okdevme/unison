import type { Browser } from 'wxt/browser'
import type { UiClient } from './clients'
import type { TabInfo } from './tabs'
import type {
  BackgroundMessage,
  BackgroundUiMessage,
  BindResponse,
  ContentMessage,
  FrameVideos,
  PollResponse,
  UiMessage,
} from '@/core/protocol'
import type { ApplyCommand, Candidate, ParticipantRecord, SessionRecord } from '@/core/types'
import { browser } from 'wxt/browser'
import { pageTitle } from '@/core/page/tab-icon'
import { SyncEngine } from '@/core/sync/engine'
import { urlKey } from '@/core/sync/url-key'
import { Bindings, placeOf } from './bindings'
import { Highlights } from './highlights'
import { OffsetMemory } from './offsets'
import { Players } from './players'
import { saveSession } from './storage'
import { focusTab, sendToFrame } from './tabs'
import { viewState } from './view'

const TICK_MS = 250
/** Poll a participant when its last report is older than this, ms. */
const POLL_AFTER_MS = 900
const POLL_AFTER_PAUSED_MS = 3000
const BIND_RETRY_MS = 2000
const PERSIST_PLAYING_MS = 2000
/** How long a tab is shown to make the browser decode its picture again, ms. */
const WAKE_MS = 600
/** How long a video may take to play once clicked for (`unblock`), ms. */
const UNBLOCK_MS = 700

type Sender = Browser.runtime.MessageSender

/** Background coordinator: owns the session, talks to content scripts and UI clients. */
export class Hub {
  readonly engine: SyncEngine
  private readonly players: Players
  private readonly bindings: Bindings
  private readonly highlights = new Highlights()
  /** The videos of each tab's frames, for as long as the frames are there (`onFrameConnect`). */
  private frames = new Map<number, Map<number, Candidate[]>>()
  private tabs = new Map<number, TabInfo>()
  private activeTabs = new Map<number, number>()
  private clients = new Set<UiClient>()
  private polling = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private lastPersist = 0
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private pushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    session: SessionRecord,
    private offsets = new OffsetMemory(),
  ) {
    this.engine = new SyncEngine(session, {
      now: () => Date.now(),
      apply: (p, command) => this.sendApply(p, command),
      changed: () => this.schedulePersist(),
    })
    this.players = new Players(this.engine, this.clients, this.tabs, () => this.schedulePush())
    this.bindings = new Bindings(this.engine, this.tabs, this.frames, {
      connected: () => {
        this.updateTimer()
        this.schedulePush()
      },
      changed: () => this.schedulePush(),
      rescan: tabId => this.rescan(tabId),
    })
    this.updateTimer()
    this.bindings.tryBindAll()
  }

  // ---------------------------------------------------------------- content

  /**
   * A frame has videos: known until its port closes (see `VIDEOS_PORT`). `early`: messages the port received before the
   * hub was ready.
   */
  onFrameConnect(port: Browser.runtime.Port, early: readonly unknown[] = []): void {
    const { tab, frameId = 0 } = port.sender ?? {}
    const tabId = tab?.id
    if (tabId === undefined)
      return
    this.rememberTab(tab!)
    let told: Candidate[] | null = null
    const onVideos = (message: unknown) => {
      const { candidates, bound } = message as FrameVideos
      told = candidates
      let byFrame = this.frames.get(tabId)
      if (!byFrame)
        this.frames.set(tabId, (byFrame = new Map()))
      byFrame.set(frameId, candidates)
      if (bound)
        this.bindings.reattach(bound.participantId, tabId, frameId, null)
      else this.bindings.dropStaleBinding(tabId, frameId)
      this.bindings.tryBindAll()
      this.schedulePush()
    }
    port.onMessage.addListener(onVideos)
    port.onDisconnect.addListener(() => {
      // Read, or Chrome logs it: a page put away for later (back/forward cache) closes its ports with an error.
      void browser.runtime.lastError
      const byFrame = this.frames.get(tabId)
      // Another page's by now, if the frame reloaded and told its videos before this port was seen closed.
      if (!told || byFrame?.get(frameId) !== told)
        return
      byFrame.delete(frameId)
      this.bindings.dropStaleBinding(tabId, frameId)
      this.schedulePush()
    })
    for (const message of early)
      onVideos(message)
  }

  onContentMessage(message: ContentMessage, sender: Sender): void {
    const tabId = sender.tab?.id
    if (tabId === undefined)
      return
    const frameId = sender.frameId ?? 0
    if (sender.tab)
      this.rememberTab(sender.tab)

    switch (message.type) {
      case 'report':
        if (this.bindings.reattach(message.participantId, tabId, frameId, message.report)) {
          this.bindings.note(message.participantId, message.report)
          const before = this.engine.lastReport(message.participantId)
          this.engine.onReport(message.participantId, message.report)
          // Periodic pushes only run during playback: show sound changes of a paused video too.
          if (before?.volume !== message.report.volume || before.muted !== message.report.muted)
            this.schedulePush()
        }
        break
      case 'event':
        if (this.bindings.reattach(message.participantId, tabId, frameId, message.report)) {
          this.bindings.note(message.participantId, message.report)
          this.engine.onEvent(message.participantId, message.event)
          this.engine.onReport(message.participantId, message.report)
          this.schedulePush()
        }
        break
      case 'stayed':
        if (this.bindings.isBoundTo(message.participantId, tabId, frameId))
          this.bindings.noteAddress(message.participantId)
        break
    }
  }

  private sendApply(p: ParticipantRecord, command: ApplyCommand): void {
    if (p.tabId === null)
      return
    browser.tabs
      .sendMessage(p.tabId, { type: 'apply', participantId: p.id, command } satisfies BackgroundMessage, { frameId: p.frameId })
      .then((response) => {
        if (!(response as { ok?: boolean } | undefined)?.ok)
          this.bindings.disconnect(p.id)
      })
      .catch(() => this.bindings.disconnect(p.id))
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
          this.bindings.note(p.id, r.report)
          this.engine.onReport(p.id, r.report)
        }
        else {
          this.bindings.disconnect(p.id)
        }
      })
      .catch(() => this.bindings.disconnect(p.id))
      .finally(() => this.polling.delete(p.id))
  }

  /** Try to (re)connect every disconnected participant to a matching video. */
  tryBindAll(): void {
    this.bindings.tryBindAll()
  }

  // ------------------------------------------------------------------- tabs

  rememberTab(tab: Browser.tabs.Tab): void {
    if (tab.id === undefined)
      return
    const prev = this.tabs.get(tab.id)
    // The player's title and favicon aren't the page's: cards show the page's.
    const decorated = this.players.isDecorated(tab.id)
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
        if (p.tabId === tabId)
          void this.askNavigated(p.id, tabId, p.frameId, !this.bindings.isPageOf(p, key))
      }
      this.bindings.tryBindAll()
    }
    const info = this.tabs.get(tabId)
    if ((change.title || change.favIconUrl) && info) {
      for (const p of this.engine.participants) {
        // Not of another page the video goes on in, in a corner.
        if (p.tabId === tabId && this.engine.isConnected(p.id) && this.bindings.isPageOf(p, urlKey(info.url))) {
          this.engine.update(p.id, { title: info.title || p.title, favIconUrl: info.favIconUrl ?? p.favIconUrl })
        }
      }
    }
    this.schedulePush()
  }

  /**
   * A page changed its address. Its frame tells whether it still shows the participant's video: `unbound` once it
   * doesn't. A page loaded anew has no binding to it.
   */
  private async askNavigated(id: string, tabId: number, frameId: number, away: boolean): Promise<void> {
    const response = await sendToFrame(tabId, frameId, { type: 'navigated', participantId: id, away })
    if (!(response as { ok?: boolean } | undefined)?.ok && this.engine.isConnected(id) && this.bindings.isBoundTo(id, tabId, frameId))
      this.bindings.disconnect(id)
  }

  onTabRemoved(tabId: number, info: { isWindowClosing: boolean }): void {
    this.highlights.tabRemoved(tabId)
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
    this.bindings.tryBindAll()
  }

  onTabActivated(tabId: number, windowId: number): void {
    this.activeTabs.set(windowId, tabId)
    this.highlights.tabActivated(tabId)
    if (this.clients.size)
      void this.rescan(tabId)
    this.schedulePush()
  }

  async rescan(tabId: number): Promise<void> {
    try {
      const tab = await browser.tabs.get(tabId)
      this.rememberTab(tab)
      await browser.tabs.sendMessage(tabId, { type: 'rescan' } satisfies BackgroundMessage)
      // Answered, without videos: not to be asked over and over (`Bindings.tryBindAll`).
      if (!this.frames.has(tabId))
        this.frames.set(tabId, new Map())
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
      this.players.disconnected(client)
      if (this.highlights.clientClosed(client) || client.player)
        this.schedulePush()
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

  /** Play a video whose autoplay the browser blocked: a click in Unison counts in its page in Chrome only. */
  private async unblock(participantId: string): Promise<void> {
    const p = this.engine.get(participantId)
    if (p?.tabId == null || !this.engine.isConnected(p.id))
      return
    await sendToFrame(p.tabId, p.frameId, { type: 'toggle', participantId: p.id })
    await new Promise(resolve => setTimeout(resolve, UNBLOCK_MS))
    const last = this.engine.lastReport(p.id)
    if (last?.blocked && last.paused)
      await focusTab(p.tabId)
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
          await this.players.subscribed(client)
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
        this.highlights.clear()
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
          this.offsets.forget(anchor, p)
        break
      }
      case 'nudge':
        this.engine.nudge(message.participantId, message.delta)
        break
      case 'capture-offset':
        this.engine.captureOffset(message.participantId)
        break
      case 'highlight':
        this.highlights.outline(message.tabId, message.frameId, message.candidateId)
        break
      case 'hover': {
        const p = message.participantId
          ? this.engine.get(message.participantId)
          : undefined
        this.highlights.hover(client, p, !!p && this.engine.isConnected(p.id))
        break
      }
      case 'focus': {
        const p = this.engine.get(message.participantId)
        if (p?.tabId != null)
          await focusTab(p.tabId)
        break
      }
      case 'wake':
        await this.wake(message.participantId, client)
        break
      case 'open-player':
        if (message.participantId === undefined)
          await this.players.openTab()
        else await this.players.openInPage(message.participantId)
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
          sendToFrame(p.tabId, p.frameId, { type: 'toggle', participantId: p.id })
        break
      }
      case 'unblock':
        await this.unblock(message.participantId)
        break
      case 'set-paused':
        this.engine.setPaused(message.participantId, message.paused)
        break
      case 'set-volume': {
        const p = this.engine.get(message.participantId)
        if (p?.tabId != null && this.engine.isConnected(p.id)) {
          sendToFrame(p.tabId, p.frameId, {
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
    const candidates = this.frames.get(tabId)?.get(frameId) ?? []
    const index = candidates.findIndex(c => c.id === candidateId)
    if (index < 0)
      return
    const place = placeOf(candidates, index)
    if (this.engine.participants.some(p => p.tabId === tabId))
      return
    this.rememberTab(await browser.tabs.get(tabId))
    const tab = this.tabs.get(tabId)!
    const id = crypto.randomUUID()
    const response = (await sendToFrame(tabId, frameId, { type: 'bind', participantId: id, candidateId })) as
      | BindResponse
      | undefined
    if (!response?.ok) {
      // Not there any more: the videos the tab does have are shown instead.
      this.frames.get(tabId)?.delete(frameId)
      await this.rescan(tabId)
      return
    }
    const record = {
      id,
      tabId,
      frameId,
      candidateId,
      urlKey: urlKey(tab.url),
      url: tab.url,
      title: tab.title,
      favIconUrl: tab.favIconUrl,
      duration: candidates[index].duration,
      place,
      protected: response.report.protected || undefined,
    }
    if (!this.engine.anchor) {
      this.engine.setAnchor(record, response.report)
      this.engine.connect(id, response.report, { align: false })
    }
    else {
      const follower = this.engine.addFollower(record, this.offsets.get(this.engine.anchor, record))
      this.engine.connect(id, response.report, { align: follower.offset !== null })
    }
    this.bindings.note(id, response.report)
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
    this.highlights.participantRemoved(p.id)
    if (p.tabId !== null)
      sendToFrame(p.tabId, p.frameId, { type: 'unbind', participantId: p.id })
  }

  private push(client: UiClient): void {
    if (!client.subscribed)
      return
    const message: BackgroundUiMessage = {
      type: 'state',
      state: viewState({
        engine: this.engine,
        tabs: this.tabs,
        frames: this.frames,
        activeTabId: client.windowId !== null
          ? this.activeTabs.get(client.windowId)
          : undefined,
        hovered: this.highlights.participantId,
        player: this.players.view(),
      }),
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
    if (now - this.bindings.lastAttempt > BIND_RETRY_MS)
      this.bindings.tryBindAll()
    if (this.engine.phase === 'playing' && now - this.lastPersist > PERSIST_PLAYING_MS)
      this.persistNow()
    if (this.clients.size) {
      for (const client of this.clients) this.push(client)
    }
    this.updateTimer()
  }
}
