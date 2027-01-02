import type { Browser } from 'wxt/browser'

type Listener = (...args: unknown[]) => void

function fakeEvent() {
  const listeners = new Set<Listener>()
  return {
    addListener: (fn: Listener) => void listeners.add(fn),
    removeListener: (fn: Listener) => void listeners.delete(fn),
    hasListeners: () => listeners.size > 0,
    emit: (...args: unknown[]) => listeners.forEach(fn => fn(...args)),
  }
}

/** A port as its receiver gets it, with what its other side does. */
export function fakePort(sender?: { tab?: Partial<Browser.tabs.Tab>, frameId?: number }) {
  const onMessage = fakeEvent()
  const onDisconnect = fakeEvent()
  const port = {
    name: 'test',
    sender,
    onMessage,
    onDisconnect,
  } as unknown as Browser.runtime.Port
  return { port, onMessage, onDisconnect }
}
