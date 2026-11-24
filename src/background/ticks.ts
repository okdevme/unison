import type { Browser } from 'wxt/browser'

/**
 * Keeps time for a content script whose page can't (see `ticks` in `src/content/ticks.ts`): the first message is the
 * period in ms, then the port gets a message every period until it closes.
 */
export function serveTicks(port: Browser.runtime.Port): void {
  let timer: ReturnType<typeof setInterval> | undefined
  port.onMessage.addListener((ms: unknown) => {
    clearInterval(timer)
    if (typeof ms === 'number' && ms > 0)
      timer = setInterval(() => port.postMessage(0), ms)
  })
  port.onDisconnect.addListener(() => clearInterval(timer))
}
