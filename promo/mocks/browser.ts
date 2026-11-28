/**
 * Stand-in for `wxt/browser` in the store images (see `promo/vite.config.ts`). The Unison UI port answers with a fixed
 * view state, storage lives in memory. Call `setup` before the app mounts.
 */
import type { ViewState } from '@/core/protocol'

type Listener = (...args: any[]) => void

function event() {
  const listeners = new Set<Listener>()
  return {
    addListener: (l: Listener) => listeners.add(l),
    removeListener: (l: Listener) => listeners.delete(l),
    hasListener: (l: Listener) => listeners.has(l),
    emit: (...args: unknown[]) => listeners.forEach(l => l(...args)),
  }
}

let state: ViewState | null = null
const storage = new Map<string, unknown>()

export function setup(options: { state: ViewState, storage?: Record<string, unknown> }) {
  state = options.state
  storage.clear()
  for (const [key, value] of Object.entries(options.storage ?? {}))
    storage.set(key, structuredClone(value))
}

/** A port that answers `subscribe` with the state. Mirror ports never answer (see `mocks/mirror.ts`). */
function connect(info?: { name?: string }) {
  const onMessage = event()
  const onDisconnect = event()
  return {
    name: info?.name ?? '',
    onMessage,
    onDisconnect,
    postMessage(message: { type?: string }) {
      if (message?.type === 'subscribe' && state)
        queueMicrotask(() => onMessage.emit({ type: 'state', state }))
    },
    disconnect() {},
  }
}

const onChanged = event()

export const browser = {
  runtime: {
    id: 'promo',
    connect,
    getURL: (path: string) => path,
    lastError: undefined,
  },
  windows: {
    getCurrent: async () => ({ id: 1 }),
  },
  storage: {
    local: {
      get: async (key?: string | string[] | null) => {
        const keys = key == null
          ? [
              ...storage.keys(),
            ]
          : Array.isArray(key)
            ? key
            : [key]
        return Object.fromEntries(keys.filter(k => storage.has(k)).map(k => [
          k,
          structuredClone(storage.get(k)),
        ]))
      },
      set: async (items: Record<string, unknown>) => {
        const changes: Record<string, { newValue: unknown }> = {}
        for (const [key, value] of Object.entries(items)) {
          storage.set(key, structuredClone(value))
          changes[key] = { newValue: value }
        }
        onChanged.emit(changes, 'local')
      },
    },
    onChanged,
  },
}

export type { Browser } from 'wxt/browser'
