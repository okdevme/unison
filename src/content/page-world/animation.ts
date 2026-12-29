/** Sent by the content script to the page's own world: `detail` switches the pump on or off. */
const PUMP_EVENT = 'unison:animation-pump'
/** How often frame callbacks run while pumped: enough for subtitles and clocks. */
const PUMP_MS = 50
const INSTALLED = Symbol.for('unison.animation-pump')

let holds = 0

function pump(on: boolean): void {
  window.dispatchEvent(new CustomEvent(PUMP_EVENT, { detail: on }))
}

/** Keep the animation frames of this frame's page running while its tab is hidden, until released. */
export function keepAnimating(): () => void {
  if (holds++ === 0)
    pump(true)
  let released = false
  return () => {
    if (released)
      return
    released = true
    if (--holds === 0)
      pump(false)
  }
}

/**
 * Runs in the page's main world. Hidden tabs get no animation frames, and many players update their subtitles from
 * them, so a mirrored video kept showing the subtitle its tab had when it was left. While pumped, the frame callbacks
 * of a hidden page run from a timer instead, and on every time update of its videos, which hidden tabs don't
 * throttle.
 */
export function installAnimationPump(): void {
  const w = window as Window & { [INSTALLED]?: true }
  // Injected again into open tabs when the extension updates.
  if (w[INSTALLED])
    return
  w[INSTALLED] = true
  const request = window.requestAnimationFrame
  const cancel = window.cancelAnimationFrame
  /** Callbacks requested through the pump that haven't run yet, by their native id. */
  const pending = new Map<number, FrameRequestCallback>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (!document.hidden)
      return
    const now = performance.now()
    const due = [...pending]
    pending.clear()
    for (const [id, callback] of due) {
      cancel.call(window, id)
      try {
        callback(now)
      }
      catch (error) {
        reportError(error)
      }
    }
  }
  const schedule = () => {
    if (document.hidden && pending.size && timer === undefined)
      timer = setTimeout(flush, PUMP_MS)
  }
  const pumped: typeof window.requestAnimationFrame = (callback) => {
    const id = request.call(window, (time) => {
      if (pending.delete(id))
        callback(time)
    })
    pending.set(id, callback)
    schedule()
    return id
  }
  const cancelPumped: typeof window.cancelAnimationFrame = (id) => {
    pending.delete(id)
    cancel.call(window, id)
  }

  let listeners: AbortController | null = null
  window.addEventListener(PUMP_EVENT, (event) => {
    const on = (event as CustomEvent<unknown>).detail === true
    if (on === !!listeners)
      return
    if (on) {
      listeners = new AbortController()
      document.addEventListener('visibilitychange', schedule, { signal: listeners.signal })
      document.addEventListener('timeupdate', flush, { capture: true, signal: listeners.signal })
      window.requestAnimationFrame = pumped
      window.cancelAnimationFrame = cancelPumped
      schedule()
    }
    else {
      listeners?.abort()
      listeners = null
      clearTimeout(timer)
      timer = undefined
      // Callbacks still pending run natively once the tab shows again.
      if (window.requestAnimationFrame === pumped)
        window.requestAnimationFrame = request
      if (window.cancelAnimationFrame === cancelPumped)
        window.cancelAnimationFrame = cancel
    }
  })
}
