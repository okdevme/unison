import type { UiClient } from './clients'
import type { TabInfo } from './tabs'
import type { BackgroundUiMessage, PlayerHandoff, PlayerView } from '@/core/protocol'
import type { SyncEngine } from '@/core/sync/engine'
import { browser } from 'wxt/browser'
import unisonIcon from '@/assets/icon.svg?raw'
import { composeIcon } from '@/core/page/tab-icon'
import { faviconData } from './favicon'
import { focusTab, sendToFrame } from './tabs'

/** How long a player closed for another one is given to hand over its state, ms. */
const HANDOFF_TIMEOUT_MS = 1000
/** A handover not taken by a new player within this is dropped, ms. */
const HANDOFF_TTL_MS = 60_000
const HANDOFF_KEY = 'unison:handoff'

interface StoredHandoff {
  state: PlayerHandoff
  at: number
}

/** The Unison Players among the UI clients: one is open at a time, in a tab of its own or in the page of a video. */
export class Players {
  /** Tabs titled and iconed as the Unison Player's, which is open in one of their pages; by the player's client. */
  private decorated = new Map<number, UiClient>()

  constructor(
    private readonly engine: SyncEngine,
    private readonly clients: ReadonlySet<UiClient>,
    private readonly tabs: ReadonlyMap<number, TabInfo>,
    /** What the UI shows of the players changed. */
    private readonly changed: () => void,
  ) {}

  /** Whether the tab has the player's title and favicon instead of its page's. */
  isDecorated(tabId: number): boolean {
    return this.decorated.has(tabId)
  }

  /** The open Unison Player; the newest one if there are several for a moment. */
  private get current(): UiClient | null {
    let found: UiClient | null = null
    for (const client of this.clients) {
      if (client.player && !client.closing && client.port.sender?.tab?.id !== undefined)
        found = client
    }
    return found
  }

  view(): PlayerView | null {
    const client = this.current
    const tabId = client?.port.sender?.tab?.id
    return client?.player && tabId !== undefined
      ? { tabId, participantId: client.player.embedded }
      : null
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
        await sendToFrame(tabId, sender?.frameId ?? 0, { type: 'close-page-player' })
      else await browser.tabs.remove(tabId).catch(() => {})
    }
    this.changed()
  }

  /** Open the Unison Player in a tab of its own, or bring it to the front. */
  async openTab(): Promise<void> {
    const current = this.current
    const currentTab = current?.port.sender?.tab?.id
    if (current?.player?.embedded === null && currentTab !== undefined)
      return focusTab(currentTab)
    await this.closePlayers()
    const url = browser.runtime.getURL('/player.html')
    const tabs = await browser.tabs.query({})
    const open = tabs.find(tab => tab.url?.startsWith(url))
    if (open?.id !== undefined)
      await focusTab(open.id)
    else await browser.tabs.create({ url }).catch(() => {})
  }

  /**
   * Open the Unison Player in the page of a video, which shows the video itself in its slot: for videos whose picture
   * can't be mirrored, such as protected ones. The player's script is injected into the video's frame on demand.
   */
  async openInPage(participantId: string): Promise<void> {
    const current = this.current
    const currentTab = current?.port.sender?.tab?.id
    if (current?.player?.embedded === participantId && currentTab !== undefined)
      return focusTab(currentTab)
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
    await sendToFrame(p.tabId, p.frameId, { type: 'open-page-player', participantId: p.id })
    await focusTab(p.tabId)
  }

  /** The Unison Player opened in a page of a tab: the tab gets the player's title and favicon. */
  private async decorate(client: UiClient): Promise<void> {
    const tabId = client.port.sender?.tab?.id
    if (tabId === undefined || client.player?.embedded == null)
      return
    this.decorated.set(tabId, client)
    const favicon = await faviconData(this.tabs.get(tabId)?.favIconUrl ?? client.port.sender?.tab?.favIconUrl)
    if (this.decorated.get(tabId) === client) {
      await sendToFrame(tabId, 0, {
        type: 'decorate-tab',
        icon: composeIcon(unisonIcon, favicon),
      })
    }
  }

  /** The Unison Player closed: its tab gets the page's own title and favicon back. */
  disconnected(client: UiClient): void {
    const tabId = client.port.sender?.tab?.id
    if (tabId === undefined || this.decorated.get(tabId) !== client)
      return
    this.decorated.delete(tabId)
    void sendToFrame(tabId, 0, { type: 'undecorate-tab' })
  }

  /** A Unison Player connected: it takes over from any other one, with what that one handed over. */
  async subscribed(client: UiClient): Promise<void> {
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
}
