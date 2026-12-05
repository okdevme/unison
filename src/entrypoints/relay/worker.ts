import type { RawFrame } from '@/content/relay'

/** Messages to the relay's worker: the port to the player once the hub handed it over, and the frames. */
export type RelayInput
  = | { port: MessagePort }
    | { frame: RawFrame }

const scope = globalThis as unknown as {
  addEventListener: (type: 'message', listener: (e: MessageEvent<RelayInput>) => void) => void
}

let port: MessagePort | null = null
let waiting: RawFrame | null = null

function pass(frame: RawFrame): void {
  if (port)
    port.postMessage(frame, [frame.data])
  else
    waiting = frame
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
  }
  else {
    pass(data.frame)
  }
})
