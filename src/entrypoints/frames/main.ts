import type { RawCommand } from '@/player/pictures/worker/raw-worker'
import { showInWorker } from '@/player/pictures/picture'
import { relayPort } from '@/player/pictures/relay-port'

/**
 * A picture of the page player that a tab sends as frames (`FramesHost`): the worker the player tab uses
 * (`raw-worker.ts`) draws them into this frame's canvas, taking them from the hub under the token in this frame's
 * address. Only messages of the page this frame is in, with the key in its address, are taken: frames that came over
 * the tab's port, and whether the page is hidden.
 */
const [token = '', key = ''] = location.hash.slice(1).split('.')
const canvas = document.querySelector('canvas')!
/** The private port to the page player, once it came. */
let port: MessagePort | null = null
const picture = showInWorker(canvas, (output) => {
  if (!port)
    return
  if (output.type === 'shown')
    Object.assign(canvas, { framesShown: output.shown })
  port.postMessage(output)
})
const visibility = () => picture.post({ type: 'hidden', hidden: document.hidden })
document.addEventListener('visibilitychange', visibility)
visibility()

addEventListener('message', (e: MessageEvent<{ key?: string }>) => {
  const [own] = e.ports
  if (e.source !== parent || !key || e.data?.key !== key || !own)
    return
  port = own
  port.onmessage = ({ data }: MessageEvent<RawCommand>) => {
    picture.post(data, data.type === 'frame'
      ? [data.data]
      : [])
  }
  if (token) {
    const relay = relayPort(token)
    picture.post({ type: 'port', port: relay.port }, [relay.port])
    addEventListener('pagehide', relay.stop)
  }
})
