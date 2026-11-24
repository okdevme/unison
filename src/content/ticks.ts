import type { Browser } from 'wxt/browser'
import { browser } from 'wxt/browser'
import { TICKS_PORT } from '@/core/protocol'

/** Share of the period ticks of two clocks must be apart to count both. */
const EITHER_SPACING = 0.75
/** A port to the background closing sooner than this is opened again only after it. */
const RECONNECT_MS = 1000
/** The worker's whole code: it only keeps time. */
const WORKER = 'onmessage = e => { clearInterval(self.t); if (e.data > 0) self.t = setInterval(() => postMessage(0), e.data) }'

/**
 * Calls `tick` every `ms` until stopped, also in hidden tabs. Chrome throttles the timers of a hidden page that plays
 * no sound to one wake up a second (setTimeout, setInterval, scheduler.postTask, AbortSignal.timeout alike), which
 * mirrored videos at 1 fps while their tab was silent (paused, muted, a quiet start) until it was heard again.
 *
 * Timers of a dedicated worker aren't throttled, and the messages it posts reach the page as they come. Where the
 * page's content security policy keeps the worker from starting (YouTube, also for content scripts), the background
 * keeps time over a port (`TICKS_PORT`): its timers aren't throttled either, and it is idle enough to keep them. The
 * Unison Player's weren't: drawing the pictures held up a tick every 16 ms or more about seven times a second, which
 * missed frames of a 60 fps video. The page's own timer keeps ticking too: it is exact while the tab is in sight or
 * heard, while the background's ticks take a detour through the browser.
 */
export function ticks(ms: number, tick: () => void): () => void {
  let worker: Worker | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let port: Browser.runtime.Port | null = null
  let stopped = false
  /** With two clocks, the earlier of their ticks counts, at most one each `ms` or so. */
  let last = Number.NEGATIVE_INFINITY
  const either = () => {
    const now = performance.now()
    if (now - last < ms * EITHER_SPACING)
      return
    last = now
    tick()
  }

  const connect = () => {
    if (stopped)
      return
    const at = performance.now()
    try {
      port = browser.runtime.connect({ name: TICKS_PORT })
    }
    catch {
      // The extension was updated or removed: only the page's timer is left.
      return
    }
    port.onMessage.addListener(either)
    // The service worker restarted: connect again, right away unless it keeps closing.
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError
      port = null
      if (performance.now() - at < RECONNECT_MS)
        setTimeout(connect, RECONNECT_MS)
      else
        connect()
    })
    port.postMessage(ms)
  }
  const fallback = () => {
    worker?.terminate()
    worker = null
    if (stopped || timer !== undefined)
      return
    // Exact while the tab is in sight or heard; the background's ticks cover the rest.
    timer = setInterval(either, ms)
    connect()
  }

  try {
    const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }))
    try {
      worker = new Worker(url)
    }
    finally {
      URL.revokeObjectURL(url)
    }
    worker.addEventListener('message', tick)
    // A worker the policy blocks fails to load asynchronously.
    worker.addEventListener('error', fallback)
    worker.postMessage(ms)
  }
  catch {
    fallback()
  }
  return () => {
    stopped = true
    worker?.terminate()
    worker = null
    clearInterval(timer)
    const p = port
    port = null
    p?.disconnect()
  }
}
