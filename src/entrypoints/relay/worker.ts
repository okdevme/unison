import type { BitmapFrame, Hello, RawFrame } from '@/content/mirror/frame-relay'

/**
 * Messages to the relay's worker: the port to the player once the hub handed it over, and the frames, or the port the
 * content script sends them through, to hand on to the player.
 */
export type RelayInput
  = | { port: MessagePort }
    | { frame: RawFrame }
    | { source: MessagePort }

/** What the player's picture gets through its port: frames, or a port more frames come through (after a hello). */
export type RelayOutput = RawFrame | BitmapFrame | Hello | { source: MessagePort }

const scope = globalThis as unknown as {
  addEventListener: (type: 'message', listener: (e: MessageEvent<RelayInput>) => void) => void
}

let port: MessagePort | null = null
let waiting: RawFrame | null = null
let source: MessagePort | null = null

function pass(frame: RawFrame): void {
  if (port)
    port.postMessage(frame satisfies RelayOutput, [frame.data])
  else
    waiting = frame
}

function handOn(): void {
  if (port && source) {
    port.postMessage({ source } satisfies RelayOutput, [source])
    source = null
  }
}

/**
 * Passes the frames of the relay (`main.ts`) on to the player. Posting a frame to another process copies all of it, and
 * the relay is in the video's page, on its main thread: done there, it took the page 3 to 4 ms a frame of 1440p.
 * Handing it to this worker moves it, which costs nothing.
 */
scope.addEventListener('message', ({ data }) => {
  if ('port' in data) {
    port = data.port
    const frame = waiting
    waiting = null
    if (frame)
      pass(frame)
    handOn()
  }
  else if ('source' in data) {
    source = data.source
    handOn()
  }
  else {
    pass(data.frame)
  }
})
