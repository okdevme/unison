import type { Browser } from 'wxt/browser'
import type { PlayerHandoff } from '@/core/protocol'

/** A connected popup, side panel or Unison Player. */
export interface UiClient {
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
