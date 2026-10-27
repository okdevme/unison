import type { Browser } from 'wxt/browser'

/**
 * Hand a freshly connected port over once `ready` resolves. Messages that arrive while a port has no listener are
 * dropped, so the ones received in the meantime are held and passed along. Ports closed by then are skipped.
 */
export function acceptWhenReady<T>(
  port: Browser.runtime.Port,
  ready: Promise<T>,
  accept: (value: T, early: unknown[]) => void,
): void {
  const early: unknown[] = []
  const hold = (message: unknown) => void early.push(message)
  let open = true
  const close = () => (open = false)
  port.onMessage.addListener(hold)
  port.onDisconnect.addListener(close)
  void ready.then((value) => {
    port.onMessage.removeListener(hold)
    port.onDisconnect.removeListener(close)
    if (open)
      accept(value, early)
  })
}
