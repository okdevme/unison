import type { BackgroundMessage } from '@/core/protocol'
import { browser } from 'wxt/browser'

export interface TabInfo {
  url: string
  title: string
  favIconUrl?: string
}

/** Sends a message to the content script of a frame; undefined if there is none. */
export function sendToFrame(tabId: number, frameId: number, message: BackgroundMessage): Promise<unknown> {
  return browser.tabs.sendMessage(tabId, message, { frameId }).catch(() => undefined)
}

/** Brings a tab and its window to the front. */
export async function focusTab(tabId: number): Promise<void> {
  const tab = await browser.tabs.update(tabId, { active: true }).catch(() => undefined)
  if (tab?.windowId !== undefined)
    await browser.windows.update(tab.windowId, { focused: true }).catch(() => {})
}
