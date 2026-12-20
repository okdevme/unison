import type { RawInput, RawOutput } from '@/player/raw-worker'
import { relayPort } from '@/player/frames'

/**
 * A picture of the page player that a tab sends as frames (`FramesHost`): the worker the player tab uses
 * (`raw-worker.ts`) draws them into this frame's canvas, taking them from the hub under the token in this frame's
 * address. Only messages of the page this frame is in, with the key in its address, are taken: frames that came over
 * the tab's port, and whether the page is hidden.
 */
const [token = '', key = ''] = location.hash.slice(1).split('.')
const canvas = document.querySelector('canvas')!
const worker = new Worker(new URL('../../player/raw-worker.ts', import.meta.url), { type: 'module' })
const offscreen = canvas.transferControlToOffscreen()
worker.postMessage({ type: 'init', canvas: offscreen } satisfies RawInput, [offscreen])
const visibility = () => worker.postMessage({ type: 'hidden', hidden: document.hidden } satisfies RawInput)
document.addEventListener('visibilitychange', visibility)
visibility()

addEventListener('message', (e: MessageEvent<{ key?: string }>) => {
  const port = e.ports[0]
  if (e.source !== parent || !key || e.data?.key !== key || !port)
    return
  worker.onmessage = ({ data }: MessageEvent<RawOutput>) => {
    if (data.type === 'shown')
      Object.assign(canvas, { framesShown: data.shown })
    port.postMessage(data)
  }
  port.onmessage = ({ data }: MessageEvent<RawInput>) => {
    worker.postMessage(data, data.type === 'frame'
      ? [data.data]
      : [])
  }
  if (token) {
    const relay = relayPort(token)
    worker.postMessage({ type: 'port', port: relay.port } satisfies RawInput, [relay.port])
    addEventListener('pagehide', relay.stop)
  }
})
