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
  /**
   * Chrome serves the relay under an id of the session's (`use_dynamic_url`), so that pages can't find the extension by
   * its URL; the document it loads has the extension's origin all the same.
   */
  private readonly url = browser.runtime.getURL('/relay.html' as '/')
  private readonly origin = new URL(browser.runtime.getURL('/')).origin
  /** Until the relay page loads, the frame holds an empty document of the page's own. */
  private loaded = false
  /** The port the frames go through, once handed to the relay (`direct`). */
  private channel: MessageChannel | null = null

  constructor(
    private readonly token: string,
    /**
     * Send the frames through a port of their own that the relay hands on to the player, rather than through the relay.
     * Chrome passes messages between the windows of two processes through the browser's (2 % of a 12-thread CPU for
     * two pictures), its ports go straight from one to the other. Firefox's ports go through the parent process too, and
     * a port's message is copied in the sending thread: there the relay's worker posts them, off the page's.
     */
    private readonly direct = false,
  ) {
    const root = this.host.attachShadow({ mode: 'closed' })
    this.host.style.display = 'none'
    this.frame.addEventListener('load', () => this.loaded = true)
    this.frame.src = `${this.url}#${token}`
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
    if (!this.direct) {
      target.postMessage({ token: this.token, frame }, this.origin)
      return 'sent'
    }
    if (!this.channel) {
      this.channel = new MessageChannel()
      target.postMessage({ token: this.token, port: this.channel.port2 }, this.origin, [this.channel.port2])
    }
    this.channel.port1.postMessage(frame)
    return 'sent'
  }

  dispose(): void {
    this.channel?.port1.close()
    this.host.remove()
  }
}
