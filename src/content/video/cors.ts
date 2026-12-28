import type { VideoController } from './controller'

/** How long the server may take to answer the probe, ms. */
const PROBE_MS = 5000

/** Attempts under way or done, per element: players opened one after another share them. */
const attempts = new WeakMap<HTMLVideoElement, { url: string, attempt: Promise<boolean> }>()

/**
 * The address of a video loaded straight from a server (not through Media Source, whose pictures are never
 * cross-origin), if it is loaded without CORS.
 */
export function uncorsedSource(video: HTMLVideoElement): string | null {
  if (video.crossOrigin !== null || video.mediaKeys)
    return null
  const src = video.currentSrc
  try {
    const url = new URL(src)
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? src
      : null
  }
  catch {
    return null
  }
}

/** Whether the server of `url` lets the page read it without credentials, as a `crossorigin="anonymous"` video. */
export async function allowsCors(url: string): Promise<boolean> {
  // Firefox lets content scripts read across origins with the extension's permissions: the page's own fetch tells.
  const pageFetch = (globalThis as { content?: { fetch: typeof fetch } }).content?.fetch ?? fetch
  try {
    const response = await pageFetch(url, {
      mode: 'cors',
      credentials: 'omit',
      headers: { Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(PROBE_MS),
    })
    response.body?.cancel().catch(() => {})
    return response.ok
  }
  catch {
    return false
  }
}

/**
 * Makes the picture of a cross-origin video readable, if its server allows it: sites that load their video from
 * another origin (a CDN) without asking for CORS leave it unreadable, even where the server would allow it. The
 * element is loaded again as `crossorigin="anonymous"` where it was, through the controller so that none of it counts
 * as the user's. Should that load fail after all, the element goes back to how it was.
 *
 * Resolves to whether the picture can be read now.
 */
export function readCrossOrigin(controller: VideoController): Promise<boolean> {
  const video = controller.video
  const url = uncorsedSource(video)
  const last = attempts.get(video)
  // Made already for this video (loaded with CORS since, if it worked).
  if (last && (!url || last.url === url))
    return last.attempt
  if (!url || controller.media.adapter)
    return Promise.resolve(false)
  const attempt = loadWithCors(controller, url)
  attempts.set(video, { url, attempt })
  return attempt
}

async function loadWithCors(controller: VideoController, url: string): Promise<boolean> {
  const video = controller.video
  if (!await allowsCors(url) || uncorsedSource(video) !== url)
    return false
  if (await controller.reload(v => (v.crossOrigin = 'anonymous'))) {
    watchFailures(video)
    return true
  }
  await controller.reload(v => v.removeAttribute('crossorigin'))
  return false
}

/**
 * The page may load another video into the element later, from a server that doesn't allow CORS, which then fails to
 * load: the element goes back to loading it as the page asked.
 */
function watchFailures(video: HTMLVideoElement): void {
  const onError = () => {
    if (video.crossOrigin !== 'anonymous' || !video.error)
      return
    video.removeEventListener('error', onError)
    attempts.delete(video)
    video.removeAttribute('crossorigin')
    video.load()
  }
  video.addEventListener('error', onError)
}
