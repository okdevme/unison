import type { FramePictureInput } from '@/player/frames-host'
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
if (token) {
  const relay = relayPort(token)
  worker.postMessage({ type: 'port', port: relay.port } satisfies RawInput, [relay.port])
  addEventListener('pagehide', relay.stop)
}

// Frames taken in and shown, nothing of the pictures: the page may read them too.
worker.addEventListener('message', ({ data }: MessageEvent<RawOutput>) => parent.postMessage({ output: data }, '*'))

const visibility = () => worker.postMessage({ type: 'hidden', hidden: document.hidden } satisfies RawInput)
document.addEventListener('visibilitychange', visibility)
visibility()

addEventListener('message', (e: MessageEvent<FramePictureInput>) => {
  if (e.source !== parent || !key || e.data?.key !== key)
    return
  const input = e.data.input
  worker.postMessage(input, input.type === 'frame'
    ? [input.data]
    : [])
})
