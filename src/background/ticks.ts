import type { Browser } from 'wxt/browser'
import type { Pace } from '@/core/timing/pace'
import { PaceKeeper } from '@/core/timing/pace'

/**
 * Keeps time for a content script whose page can't (see `ticks` in `src/content/ticks.ts`): it tells the pace, and the
 * port gets a message every tick until it closes.
 */
export function serveTicks(port: Browser.runtime.Port): void {
  const keeper = new PaceKeeper(() => port.postMessage(0))
  port.onMessage.addListener((pace: unknown) => keeper.set(pace as Pace))
  port.onDisconnect.addListener(() => keeper.stop())
}
