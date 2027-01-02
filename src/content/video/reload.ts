import type { ApplyCommand } from '@/core/types'

/** How long the element may take to load its video (`load`), ms. */
const LOAD_MS = 10_000
/** A video loading in a hidden tab is given this long before it is taken for put off by the browser, ms. */
const PUT_OFF_MS = 1000
/** How long playing something for `allowHiddenLoads` may take (some 40 ms), ms. */
const ALLOW_MS = 1000

/** Where a video is meant to be once its element loaded it again, as of `at`. */
export interface Resume {
  time: number
  at: number
  paused: boolean
  rate: number
}

/** A command while the element loads its video again: moves where it is to go on. */
export function redirect(resume: Resume, cmd: ApplyCommand): void {
  const now = Date.now()
  if (cmd.rate !== undefined)
    resume.rate = cmd.rate
  if (cmd.time !== undefined) {
    resume.time = cmd.time
    resume.at = cmd.at
  }
  else if (!resume.paused) {
    resume.time += ((now - resume.at) / 1000) * resume.rate
    resume.at = now
  }
  if (cmd.paused !== undefined)
    resume.paused = cmd.paused
}

/**
 * Has the element load its video whether it plays or not, by `start` if raising its `preload` isn't enough. The page
 * gets its `preload` back afterwards. Resolves to whether the element loaded it.
 */
async function load(
  video: HTMLVideoElement,
  start: () => void,
  /** The video is let go of. */
  disposed: AbortSignal,
): Promise<boolean> {
  const preload = video.getAttribute('preload')
  const loaded = new Promise<boolean>((resolve) => {
    const done = new AbortController()
    const signal = AbortSignal.any([
      done.signal,
      disposed,
      AbortSignal.timeout(LOAD_MS),
    ])
    const finish = (ok: boolean) => {
      resolve(ok)
      done.abort()
    }
    video.addEventListener('loadedmetadata', () => finish(true), { signal })
    video.addEventListener('error', () => finish(false), { signal })
    signal.addEventListener('abort', () => finish(false))
  })
  // A paused video would show no picture of `preload="none"`.
  video.preload = 'auto'
  start()
  const ok = await loaded
  if (preload === null)
    video.removeAttribute('preload')
  else video.setAttribute('preload', preload)
  return ok
}

/** Loads the element's video again after `change` (its CORS mode, say). Resolves to whether the element loaded it. */
export async function loadAgain(
  video: HTMLVideoElement,
  change: (video: HTMLVideoElement) => void,
  disposed: AbortSignal,
): Promise<boolean> {
  await allowHiddenLoads(video)
  if (disposed.aborted)
    return false
  change(video)
  return load(video, () => video.load(), disposed)
}

/**
 * The page gave the element a video that isn't loading: not before it is played (`preload="none"`, as embedded players
 * do), or, in Chrome, not before the tab is shown (`allowHiddenLoads`). Only videos of a file: streams are fed by the
 * page, which has its own idea of when.
 */
export function isUnloaded(video: HTMLVideoElement): boolean {
  if (video.readyState > HTMLMediaElement.HAVE_NOTHING || video.error || !/^(?:https?|file):/.test(video.currentSrc))
    return false
  return video.networkState === HTMLMediaElement.NETWORK_IDLE
    || (video.networkState === HTMLMediaElement.NETWORK_LOADING && document.hidden)
}

/** Videos `loadFirst` is loading. */
const loading = new WeakSet<HTMLVideoElement>()

/** Loads a video its page left for later (`isUnloaded`), so that it is known, and shows a picture, before it plays. */
export async function loadFirst(video: HTMLVideoElement, disposed = new AbortController().signal): Promise<void> {
  if (loading.has(video) || !isUnloaded(video))
    return
  loading.add(video)
  try {
    const putOff = () => video.networkState === HTMLMediaElement.NETWORK_LOADING
    // It may be on its way all the same.
    if (putOff())
      await new Promise(resolve => setTimeout(resolve, PUT_OFF_MS))
    await allowHiddenLoads(video)
    if (disposed.aborted || !isUnloaded(video))
      return
    // Raising `none` starts it; anything else was meant to load already.
    const again = putOff() || video.getAttribute('preload') !== 'none'
    await load(video, () => {
      if (again)
        video.load()
    }, disposed)
  }
  finally {
    loading.delete(video)
  }
}

let allowed = false

/**
 * Chrome puts off loading media in a hidden tab until it is shown, except in frames that have played some: a moment of
 * a silent, empty picture will do.
 */
async function allowHiddenLoads(video: HTMLVideoElement): Promise<void> {
  if (allowed || !document.hidden || video.played.length)
    return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2
  const context = canvas.getContext('2d')
  const player = document.createElement('video')
  player.muted = true
  const stream = canvas.captureStream()
  player.srcObject = stream
  // A canvas has a picture to play once it is drawn on.
  const draw = () => context?.fillRect(0, 0, 2, 2)
  draw()
  const timer = setInterval(draw, 50)
  await Promise.race([
    player.play().then(() => (allowed = true), () => {}),
    new Promise(resolve => setTimeout(resolve, ALLOW_MS)),
  ])
  clearInterval(timer)
  player.pause()
  for (const track of stream.getTracks())
    track.stop()
  player.srcObject = null
}
