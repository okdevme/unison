import type { MirrorEvent } from '@/core/protocol'
import { tapVideo } from '@/content/page-world/tap'
import { LARGE_PIXELS } from '@/core/copy/retainer'
import { tellClock } from './copy-clock'
import { handToPlayer } from './frame-relay'

/** The file `video` is, if the player does well to load it once more rather than have its pictures sent. */
function fileOf(video: HTMLVideoElement): { url: string, duration: number } | null {
  const { currentSrc: url, duration, videoWidth, videoHeight } = video
  const pixels = videoWidth * videoHeight
  // Hidden for a while and sought, a video has no size until its picture is read.
  const large = pixels >= LARGE_PIXELS || (!pixels && video.readyState > 0)
  // The player isn't in the private window: what it loads would be kept.
  return large && /^https?:/.test(url) && Number.isFinite(duration) && !browser.extension?.inIncognitoContext
    ? { url, duration }
    : null
}

/**
 * Lets the player show a copy of the video rather than its pictures, where the page feeds it through Media Source
 * Extensions, or it is a file of many pixels. Returns what ends that, null if there can't be a copy.
 */
export async function offerCopy(
  video: HTMLVideoElement,
  /** The token the player takes the data under. */
  token: string,
  /** The player is gone. */
  closed: AbortSignal,
  post: (message: MirrorEvent) => void,
  /** The page went on to a video that can't be copied. */
  lost: () => void,
): Promise<AbortController | null> {
  const copying = new AbortController()
  closed.addEventListener('abort', () => copying.abort())
  const { signal } = copying
  const file = fileOf(video)
  if (file) {
    post({ type: 'copy', file })
    // The page loads another.
    video.addEventListener('loadedmetadata', () => {
      const file = fileOf(video)
      if (file)
        post({ type: 'copy', file })
      else
        lost()
    }, { signal })
  }
  else {
    const port = isSecureContext && video.currentSrc.startsWith('blob:')
      ? await tapVideo(video, signal)
      : null
    if (!port || signal.aborted)
      return null
    post({ type: 'copy' })
    signal.addEventListener('abort', handToPlayer(token, port))
  }
  signal.addEventListener('abort', tellClock(video, clock => post({ type: 'clock', clock })))
  return copying
}
