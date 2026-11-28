import type { Browser } from 'wxt/browser'
import type { MirrorRelayTarget } from '@/core/protocol'
import { browser } from 'wxt/browser'
import { MIRROR_PORT } from '@/core/protocol'

/**
 * Connects a relay port from a content script (the page player) to the mirror of a video in another frame: the first
 * message names the frame, everything after is passed on both ways, and either side closing closes the other.
 */
export function relayMirrorPort(port: Browser.runtime.Port): void {
  let target: Browser.runtime.Port | null = null
  let closed = false
  const close = () => {
    if (closed)
      return
    closed = true
    for (const p of [port, target]) {
      try {
        p?.disconnect()
      }
      catch {
        // Already gone.
      }
    }
  }
  port.onDisconnect.addListener(close)
  port.onMessage.addListener((message) => {
    if (target) {
      target.postMessage(message)
      return
    }
    const { tabId, frameId } = message as MirrorRelayTarget
    target = browser.tabs.connect(tabId, { frameId, name: MIRROR_PORT })
    target.onMessage.addListener((reply) => {
      try {
        port.postMessage(reply)
      }
      catch {
        close()
      }
    })
    target.onDisconnect.addListener(() => {
      // Read, or Chrome logs it: the frame has no content script (yet), or the video went away.
      void browser.runtime.lastError
      close()
    })
  })
}
