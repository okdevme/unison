import type { RawFormat } from '@/core/encoding'
import { browser } from 'wxt/browser'

/** A frame of the picture, as `RawSender` takes it (`MirrorEvent` `frame` without its type). */
export interface RawFrame {
  timestamp: number
  width: number
  height: number
  format: RawFormat
  data: ArrayBuffer
}

/** Relays of this content script: others in the page were left by an earlier one (the extension was updated). */
const own = new WeakSet<Element>()

/**
 * A hidden frame of the extension (`relay.html`) in the video's page, which passes the frames posted to it on to the
 * Unison Player through a port of its own (`src/entrypoints/relay/main.ts`). Firefox keeps every message posted on an
 * extension port in the sending process until a garbage collection, which a quiet tab rarely has: sending 133 MB/s
 * that way grew the tab by gigabytes. A window's `postMessage` frees its copy once sent, and took the page 1 ms a frame
 * instead of 10. The frame sits in a closed shadow root, out of the page's sight, and only takes messages that carry
 * the token the player gave. Firefox runs it in the page's process, on its main thread: a worker of its own posts the
 * frames on to the player, which copies them to another process.
 */
export class FrameRelay {
  private readonly host = document.createElement('unison-relay')
  private readonly frame = document.createElement('iframe')
  private readonly origin = new URL(browser.runtime.getURL('/')).origin
  /** Until the relay page loads, the frame holds an empty document of the page's own. */
  private loaded = false

  constructor(private readonly token: string) {
    const root = this.host.attachShadow({ mode: 'closed' })
    this.host.style.display = 'none'
    this.frame.addEventListener('load', () => this.loaded = true)
    this.frame.src = `${browser.runtime.getURL('/relay.html' as '/')}#${token}`
    root.append(this.frame)
    for (const left of document.querySelectorAll('unison-relay')) {
      if (!own.has(left))
        left.remove()
    }
    own.add(this.host)
    document.documentElement.append(this.host)
  }

  /**
   * Copies `frame` to the relay: `sent`; `loading` (not sent) until it loaded; `gone` once it has no window (it was
   * taken out of the page).
   */
  send(frame: RawFrame): 'sent' | 'loading' | 'gone' {
    const target = this.frame.contentWindow
    if (!target || !this.host.isConnected)
      return 'gone'
    if (!this.loaded)
      return 'loading'
    target.postMessage({ token: this.token, frame }, this.origin)
    return 'sent'
  }

  dispose(): void {
    this.host.remove()
  }
}
