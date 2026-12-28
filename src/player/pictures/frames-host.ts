import type { RawCommand, RawOutput } from './worker/raw-worker'
import { browser } from 'wxt/browser'

/** A picture's element that can be put aside instead of taken out of the page, which would reload it. */
export type Parkable = HTMLElement & { park?: () => void }

/** Empty `parent` but for `keep`: frame pictures are parked, other children removed. */
export function clear(parent: HTMLElement, keep: Element | null = null): void {
  for (const child of Array.from(parent.children) as Parkable[]) {
    if (child === keep)
      continue
    if (child.park)
      child.park()
    else
      child.remove()
  }
}

/**
 * Move `el` into `parent` keeping its state: `moveBefore` doesn't reload a frame (a frame picture) nor reset a video,
 * inserting does. The other children go (`clear`).
 */
export function place(parent: HTMLElement, el: Parkable): void {
  clear(parent, el)
  if (el.parentElement === parent)
    return
  const target = parent as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }
  if (target.moveBefore && el.isConnected) {
    try {
      target.moveBefore(el, null)
      return
    }
    catch {
      // Another document: insert it.
    }
  }
  parent.append(el)
}

/** A picture drawn by a frame of the extension's, in the page player (`FramesHost.picture`). */
export interface FramePicture {
  element: Parkable
  post: (input: RawCommand, transfer?: Transferable[]) => void
  close: () => void
}

/**
 * Frames of the extension's (`frames.html`) showing the pictures tabs send as frames (`RawPicture`) in the page the
 * Unison Player is mounted in (the page player), one each: a content script can't start the extension's workers nor
 * reach the shared worker relayed frames come through (`relayPort`), an extension frame can. Each frame draws into a
 * canvas of its own with the worker the player tab uses (`raw-worker.ts`): Firefox showed a canvas handed to another
 * document's worker only as the page around it repainted. Tiles move the frames around with `moveBefore` (`place`),
 * and a frame no tile shows waits in `root`: taken out of the page, a frame reloads. A key in the frame's address
 * authenticates the initial message carrying the private port for worker commands and replies.
 */
export class FramesHost {
  private readonly origin = new URL(browser.runtime.getURL('/')).origin
  private readonly park = document.createElement('div')

  /** Chrome needs a secure context for the relay. Firefox can also deliver frames over the extension port. */
  static needed(): boolean {
    return !browser.tabs?.connect && (isSecureContext || !('MediaStreamTrackProcessor' in globalThis))
  }

  constructor(root: HTMLElement) {
    this.park.style.display = 'none'
    root.append(this.park)
  }

  /** A frame showing the frames relayed under `token`, telling what its worker tells (`onOutput`). */
  picture(token: string, onOutput: (output: RawOutput) => void): FramePicture {
    const key = crypto.randomUUID()
    const frame = document.createElement('iframe') as HTMLIFrameElement & Parkable
    frame.className = 'size-full'
    Object.assign(frame.style, {
      border: '0',
      display: 'block',
      pointerEvents: 'none',
      background: '#000',
    })
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.park = () => {
      if (frame.parentElement !== this.park)
        place(this.park, frame)
    }
    // A window reply would expose Chrome's stable extension id to the site through MessageEvent.origin.
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = ({ data }: MessageEvent<RawOutput>) => onOutput(data)
    frame.addEventListener('load', () => {
      frame.contentWindow?.postMessage({ key }, this.origin, [port2])
    }, { once: true })
    frame.src = `${browser.runtime.getURL('/frames.html' as '/')}#${token}.${key}`
    this.park.append(frame)
    return {
      element: frame,
      post: (input, transfer = []) => port1.postMessage(input, transfer),
      close: () => {
        port1.close()
        frame.remove()
      },
    }
  }

  dispose(): void {
    this.park.remove()
  }
}
