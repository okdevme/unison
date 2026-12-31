import type { BackgroundMessage } from '@/core/protocol'
import { browser } from 'wxt/browser'

export interface TabInfo {
  url: string
  title: string
  favIconUrl?: string
}

/** A frame may never answer (its page hangs, or goes away just then): it is given up after this, ms. */
const ANSWER_MS = 5000

/** Sends a message to the content script of a frame; undefined if there is none, or it doesn't answer. */
export function sendToFrame(tabId: number, frameId: number, message: BackgroundMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ANSWER_MS)
    browser.tabs.sendMessage(tabId, message, { frameId })
      .then(resolve, () => resolve(undefined))
      .finally(() => clearTimeout(timer))
  })
}

/** Brings a tab and its window to the front. */
export async function focusTab(tabId: number): Promise<void> {
  const tab = await browser.tabs.update(tabId, { active: true }).catch(() => undefined)
  if (tab?.windowId !== undefined)
    await browser.windows.update(tab.windowId, { focused: true }).catch(() => {})
}
