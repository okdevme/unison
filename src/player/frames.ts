import { browser } from 'wxt/browser'

let hub: MessagePort | null = null

/**
 * The port the frames a tab relays under `token` (`FrameRelay`) come through: the hub (`public/frames-hub.js`) hands
 * its other end to the relay frame claiming that token. Frames come straight from there, not through the extension's
 * messaging. `stop` stops taking them.
 */
export function relayPort(token: string): { port: MessagePort, stop: () => void } {
  if (!hub) {
    hub = new SharedWorker(browser.runtime.getURL('/frames-hub.js' as '/')).port
    hub.start()
  }
  const { port1, port2 } = new MessageChannel()
  hub.postMessage({ offer: token }, [port2])
  return {
    port: port1,
    stop: () => {
      port1.close()
      hub?.postMessage({ drop: token })
    },
  }
}
