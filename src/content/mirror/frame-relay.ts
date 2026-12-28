import type { RawFormat } from '@/core/pictures/encoding'
import { browser } from 'wxt/browser'

/** A frame of the picture, as `RawSender` takes it (`MirrorEvent` `frame` without its type). */
export interface RawFrame {
  timestamp: number
  width: number
  height: number
  format: RawFormat
  data: ArrayBuffer
  /** When the picture came up (`WallClock`), where the tab knows. */
  up?: number
}

/** A frame of the picture that stays on the GPU: posting it passes a handle of its texture (Chrome). */
export interface BitmapFrame {
  timestamp: number
  width: number
  height: number
  bitmap: ImageBitmap
  /** How long after `timestamp` it was sent, in ms (`RawSender` holds pictures back as the player asks). */
  age: number
  /** How long after their timestamps pictures typically come up, in ms: that changes at times, for good. */
  late: number
}

/** A port to the player gets this first, and is ready once the player's worker answered it. */
export interface Hello {
  hello: true
}

/** The player drew a picture (`RawSender.next`), stamped `drawn`; 0 if it has the next one already. */
export interface Drawn {
  drawn: number
}

/** The player's worker has this long to answer before the relay is taken for broken. */
const HELLO_MS = 2000

/** Relays of this content script: others in the page were left by an earlier one (the extension was updated). */
const own = new WeakSet<Element>()

/** A hidden frame of the extension (`relay.html`) in the page, for what goes to the player under `token`. */
class RelayFrame {
  private readonly host = document.createElement('unison-relay')
  private readonly frame = document.createElement('iframe')
  /**
   * Chrome serves the relay under an id of the session's (`use_dynamic_url`), so that pages can't find the extension by
   * its URL; the document it loads has the extension's origin all the same.
   */
  private readonly url = browser.runtime.getURL('/relay.html' as '/')
  private readonly origin = new URL(browser.runtime.getURL('/')).origin
  /** Until the relay page loads, the frame holds an empty document of the page's own. */
  loaded = false

  constructor(private readonly token: string, onLoad: () => void = () => {}) {
    const root = this.host.attachShadow({ mode: 'closed' })
    this.host.style.display = 'none'
    this.frame.addEventListener('load', () => {
      this.loaded = true
      onLoad()
    })
    this.frame.src = `${this.url}#${token}`
    root.append(this.frame)
    for (const left of document.querySelectorAll('unison-relay')) {
      if (!own.has(left))
        left.remove()
    }
    own.add(this.host)
    document.documentElement.append(this.host)
  }

  /** It was taken out of the page. */
  get gone(): boolean {
    return !this.frame.contentWindow || !this.host.isConnected
  }

  post(message: { frame: RawFrame | BitmapFrame } | { port: MessagePort }, transfer: Transferable[]): void {
    this.frame.contentWindow?.postMessage({ token: this.token, ...message }, this.origin, transfer)
  }

  dispose(): void {
    this.host.remove()
  }
}

/** Hands `port` to the player, which takes it under `token` (`relayPort`). Returns what ends it. */
export function handToPlayer(token: string, port: MessagePort): () => void {
  let handed = false
  const relay = new RelayFrame(token, () => {
    if (!handed)
      relay.post({ port }, [port])
    handed = true
  })
  return () => relay.dispose()
}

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
  private readonly frame: RelayFrame
  /** The port the frames go through, once handed to the relay (`direct`). */
  private channel: MessageChannel | null = null
  /** The player's worker answered through `channel`: frames can go. */
  private open = false
  private openingSince = 0

  constructor(
    token: string,
    /**
     * Send the frames through a port of their own that the relay hands on to the player, rather than through the relay.
     * Chrome passes messages between the windows of two processes through the browser's (2 % of a 12-thread CPU for
     * two pictures), its ports go straight from one to the other. Firefox's ports go through the parent process too, and
     * a port's message is copied in the sending thread: there the relay's worker posts them, off the page's.
     */
    private readonly direct = false,
    /** The port leads to the player: frames sent from now on get there (`direct`). */
    private readonly onOpen: () => void = () => {},
    /** The player drew the picture stamped so, its last one (`direct`). */
    private readonly onDrawn: (timestamp: number) => void = () => {},
  ) {
    this.frame = new RelayFrame(token, () => {
      if (this.direct && !this.channel)
        this.openChannel()
    })
  }

  /**
   * Sends `frame` to the relay, or through it (`direct`), which takes its bytes: `sent`; `loading` (not sent) until it can; `gone` once it has
   * no window (it was taken out of the page), or the player doesn't answer.
   *
   * A port says hello before any frame goes through it: Chrome's main thread hung for good in posting a bitmap that
   * stays on the GPU to a port still on its way to another process. Ports that closed or whose page went are fine.
   */
  send(frame: RawFrame | BitmapFrame): 'sent' | 'loading' | 'gone' {
    if (this.frame.gone)
      return 'gone'
    if (!this.frame.loaded)
      return 'loading'
    if (!this.direct) {
      // Moved: copied, each picture took two copies more on the page's main thread.
      this.frame.post({ frame }, 'data' in frame
        ? [frame.data]
        : [])
      return 'sent'
    }
    if (!this.channel || !this.open) {
      return performance.now() - this.openingSince > HELLO_MS
        ? 'gone'
        : 'loading'
    }
    this.channel.port1.postMessage(frame, 'bitmap' in frame
      ? [frame.bitmap]
      : [])
    return 'sent'
  }

  private openChannel(): void {
    this.channel = new MessageChannel()
    this.openingSince = performance.now()
    const { port1, port2 } = this.channel
    port1.onmessage = ({ data }: MessageEvent<Hello | Drawn>) => {
      if ('drawn' in data) {
        this.onDrawn(data.drawn)
        return
      }
      this.open = true
      this.onOpen()
    }
    this.frame.post({ port: port2 }, [port2])
    port1.postMessage({ hello: true } satisfies Hello)
  }

  dispose(): void {
    this.channel?.port1.close()
    this.frame.dispose()
  }
}
