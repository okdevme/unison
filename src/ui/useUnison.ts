import type { Browser } from 'wxt/browser'
import type { BackgroundUiMessage, UiMessage, ViewState } from '@/core/protocol'
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { browser } from 'wxt/browser'
import { UI_PORT } from '@/core/protocol'

/** Live connection to the background: exposes the view state and a command sender. */
export function useUnison() {
  const state = shallowRef<ViewState | null>(null)
  const connected = ref(false)
  let port: Browser.runtime.Port | null = null
  const windowId = ref<number | null>(null)
  let disposed = false
  let retry: ReturnType<typeof setTimeout> | null = null

  function connect() {
    if (disposed)
      return
    port = browser.runtime.connect({ name: UI_PORT })
    connected.value = true
    port.onMessage.addListener((message) => {
      const m = message as BackgroundUiMessage
      if (m.type === 'state')
        state.value = m.state
    })
    port.onDisconnect.addListener(() => {
      port = null
      connected.value = false
      // The service worker was restarted: connect again.
      if (!disposed)
        retry = setTimeout(connect, 300)
    })
    // Without a window (the page player), the hub takes the window of the tab.
    port.postMessage({ type: 'subscribe', windowId: windowId.value ?? undefined } satisfies UiMessage)
  }

  function send(message: UiMessage) {
    port?.postMessage(message)
  }

  onMounted(async () => {
    // Content scripts (the page player) have no `windows` API.
    if (browser.windows) {
      const win = await browser.windows.getCurrent()
      windowId.value = win.id ?? null
    }
    connect()
  })

  onBeforeUnmount(() => {
    disposed = true
    if (retry)
      clearTimeout(retry)
    port?.disconnect()
  })

  return { state, connected, send, windowId }
}
