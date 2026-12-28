import type { ApplyCommand } from '@/core/types'

/** How long the element may take to load its video again (`reload`), ms. */
const RELOAD_MS = 10_000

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

/** Loads the element's video again after `change` (its CORS mode, say). Resolves to whether the element loaded it. */
export async function loadAgain(
  video: HTMLVideoElement,
  change: (video: HTMLVideoElement) => void,
  /** The video is let go of. */
  disposed: AbortSignal,
): Promise<boolean> {
  const preload = video.getAttribute('preload')
  change(video)
  // Loaded whether it plays or not: a paused video would show no picture of `preload="none"`.
  video.preload = 'auto'
  video.load()
  const loaded = await new Promise<boolean>((resolve) => {
    const done = new AbortController()
    const signal = AbortSignal.any([
      done.signal,
      disposed,
      AbortSignal.timeout(RELOAD_MS),
    ])
    const finish = (ok: boolean) => {
      resolve(ok)
      done.abort()
    }
    video.addEventListener('loadedmetadata', () => finish(true), { signal })
    video.addEventListener('error', () => finish(false), { signal })
    signal.addEventListener('abort', () => finish(false))
  })
  if (preload === null)
    video.removeAttribute('preload')
  else video.setAttribute('preload', preload)
  return loaded
}
