import type { RelayInput } from './worker'
import type { RawFrame } from '@/content/mirror/frame-relay'

/**
 * Passes the frames the content script of this page posts (`FrameRelay`) on to the Unison Player's picture, through
 * the port the hub (`public/frames-hub.js`) hands over for the token in this page's address, or hands on the port the
 * content script sends them through (`direct`, Chrome). Only messages of the page this frame is in, with that token,
 * are taken. Firefox runs this frame in the page's process, on its main thread: a worker (`worker.ts`) posts the frames
 * to the player.
 */
const token = location.hash.slice(1)
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

function send(message: RelayInput, transfer: Transferable[]): void {
  worker.postMessage(message, transfer)
}

const hub = new SharedWorker('/frames-hub.js')
hub.port.onmessage = ({ ports }) => {
  const port = ports[0]
  if (port)
    send({ port }, [port])
}
hub.port.postMessage({ claim: token })

addEventListener('message', (e: MessageEvent<{ token?: string, frame?: RawFrame, port?: MessagePort }>) => {
  if (e.source !== parent || !token || e.data?.token !== token)
    return
  if (e.data.frame)
    send({ frame: e.data.frame }, [e.data.frame.data])
  else if (e.data.port)
    send({ source: e.data.port }, [e.data.port])
})
