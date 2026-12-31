import type { ContentMessage } from '@/core/protocol'
import { browser } from 'wxt/browser'
import { acceptWhenReady } from '@/background/early-port'
import { Hub } from '@/background/hub'
import { relayMirrorPort } from '@/background/mirror-relay'
import { loadOffsets, OffsetMemory } from '@/background/offsets'
import { loadSession, restoreAfterRestart } from '@/background/storage'
import { serveTicks } from '@/background/ticks'
import { MIRROR_RELAY_PORT, TICKS_PORT, UI_PORT, VIDEOS_PORT } from '@/core/protocol'

const ALIVE_KEY = 'unison:alive'

export default defineBackground(() => {
  const ready: Promise<Hub> = Promise.all([
    loadSession(),
    browser.storage.session.get(ALIVE_KEY),
    loadOffsets(),
  ]).then(
    async ([stored, alive, offsets]) => {
      // storage.session is cleared when the browser closes: a fresh browser session has new tab ids,
      // while a service worker restart keeps everything as it was.
      const restarted = !alive[ALIVE_KEY] || !stored
      if (restarted)
        await browser.storage.session.set({ [ALIVE_KEY]: true })
      return new Hub(restarted
        ? restoreAfterRestart(stored)
        : stored.session, new OffsetMemory(offsets))
    },
  )

  // Exposed for debugging from the service worker console.
  void ready.then(hub => Object.assign(globalThis, { unison: hub }))
  const withHub = (fn: (hub: Hub) => void) => void ready.then(fn)

  browser.runtime.onMessage.addListener((message, sender) => {
    withHub(hub => hub.onContentMessage(message as ContentMessage, sender))
    return false
  })

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === MIRROR_RELAY_PORT)
      return relayMirrorPort(port)
    if (port.name === TICKS_PORT)
      return serveTicks(port)
    if (port.name === VIDEOS_PORT)
      return acceptWhenReady(port, ready, (hub, early) => hub.onFrameConnect(port, early))
    if (port.name !== UI_PORT)
      return
    // A UI waking the service worker sends `subscribe` before the hub has loaded.
    acceptWhenReady(port, ready, (hub, early) => hub.onUiConnect(port, early))
  })

  browser.tabs.onUpdated.addListener((tabId, change, tab) => withHub(hub => hub.onTabUpdated(tabId, change, tab)))
  browser.tabs.onRemoved.addListener((tabId, info) => withHub(hub => hub.onTabRemoved(tabId, info)))
  browser.tabs.onReplaced.addListener((added, removed) => withHub(hub => hub.onTabReplaced(added, removed)))
  browser.tabs.onActivated.addListener(({ tabId, windowId }) => withHub(hub => hub.onTabActivated(tabId, windowId)))

  browser.runtime.onInstalled.addListener(() => {
    void injectIntoOpenTabs().then(() => withHub(hub => hub.tryBindAll()))
  })
})

/** Content scripts are not injected into tabs that were open before install/update. */
async function injectIntoOpenTabs(): Promise<void> {
  const tabs = await browser.tabs.query({
    url: ['http://*/*', 'https://*/*', 'file:///*'],
  })
  await Promise.allSettled(
    tabs.flatMap(tab =>
      tab.id === undefined || tab.discarded
        ? []
        : [
            browser.scripting.executeScript({
              target: { tabId: tab.id, allFrames: true },
              files: ['/content-scripts/content.js'],
            }),
            ...(['/content-scripts/animation.js', '/content-scripts/page-media.js'] as const).map(file =>
              browser.scripting.executeScript({
                target: { tabId: tab.id!, allFrames: true },
                files: [file],
                world: 'MAIN',
              })),
          ],
    ),
  )
}
