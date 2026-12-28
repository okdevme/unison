import type { Browser } from 'wxt/browser'
import type { Pace } from '@/core/timing/pace'
import { browser } from 'wxt/browser'
import { TICKS_PORT } from '@/core/protocol'
import { PaceKeeper } from '@/core/timing/pace'

/** Share of the period ticks of two clocks must be apart to count both. */
const EITHER_SPACING = 0.75
/** A port to the background closing sooner than this is opened again only after it. */
const RECONNECT_MS = 1000
/** The worker's whole code: it only keeps time, as `PaceKeeper` does. */
const WORKER = `let wait, beat
onmessage = ({ data: { every, rest } }) => {
  clearTimeout(wait)
  clearInterval(beat)
  const start = () => { beat = setInterval(() => postMessage(0), every) }
  if (rest > 0) wait = setTimeout(() => { start(); postMessage(0) }, rest)
  else start()
}`

/** A running clock (`ticks`). */
export interface Ticks {
  /** Tick at this pace from now on. */
  set: (pace: Pace) => void
  stop: () => void
}

/**
 * Calls `tick` every `ms`, or at the pace set since, until stopped, also in hidden tabs. Chrome throttles the timers of
 * a hidden page that plays no sound to one wake up a second (setTimeout, setInterval, scheduler.postTask,
 * AbortSignal.timeout alike), which mirrored videos at 1 fps while their tab was silent (paused, muted, a quiet start)
 * until it was heard again.
 *
 * Timers of a dedicated worker aren't throttled, and the messages it posts reach the page as they come. Where the
 * page's content security policy keeps the worker from starting (YouTube, also for content scripts), the background
 * keeps time over a port (`TICKS_PORT`): its timers aren't throttled either, and it is idle enough to keep them. The
 * Unison Player's weren't: drawing the pictures held up a tick every 16 ms or more about seven times a second, which
 * missed frames of a 60 fps video. The page's own timer keeps ticking too: it is exact while the tab is in sight or
 * heard, while the background's ticks take a detour through the browser.
 */
export function ticks(ms: number, tick: () => void): Ticks {
  let worker: Worker | null = null
  let port: Browser.runtime.Port | null = null
  let stopped = false
  /** The page's policy blocks the worker: the page's own timer and the background keep time. */
  let blocked = false
  let pace: Pace = { every: ms, rest: 0 }
  /** With two clocks, the earlier of their ticks counts, at most one each period or so. */
  let last = Number.NEGATIVE_INFINITY
  const either = () => {
    const now = performance.now()
    if (now - last < pace.every * EITHER_SPACING)
      return
    last = now
    tick()
  }
  const own = new PaceKeeper(either)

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
    port.postMessage(pace)
  }
  const fallback = () => {
    worker?.terminate()
    worker = null
    if (stopped || blocked)
      return
    blocked = true
    // Exact while the tab is in sight or heard; the background's ticks cover the rest.
    own.set(pace)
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
    worker.postMessage(pace)
  }
  catch {
    fallback()
  }
  return {
    set: (next) => {
      if (stopped)
        return
      // A clock started later has no rest to make.
      pace = { every: next.every, rest: 0 }
      worker?.postMessage(next)
      if (blocked)
        own.set(next)
      port?.postMessage(next)
    },
    stop: () => {
      stopped = true
      worker?.terminate()
      worker = null
      own.stop()
      const p = port
      port = null
      p?.disconnect()
    },
  }
}
