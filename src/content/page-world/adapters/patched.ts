import type { AdapterFactory } from './types'

/**
 * Pages may replace the element's own `play` and `pause` (or `currentTime`) with their player's (Apple TV: a rate it
 * keeps, with which it plays the element again at once when paused behind its back). Content scripts don't see such
 * changes, made in the page's world: there, the page's versions are called. The element tells the content as it is.
 */
export const patched: AdapterFactory = (video) => {
  const own = (name: string) => Object.hasOwn(video, name)
  if (!own('play') && !own('pause') && !own('currentTime'))
    return null
  return {
    name: 'page',
    state: () => null,
    seek(time) {
      video.currentTime = time
      return true
    },
    play() {
      try {
        const result: unknown = video.play()
        if (result instanceof Promise)
          result.catch(() => {})
        return true
      }
      catch {
        return false
      }
    },
    pause() {
      try {
        video.pause()
        return true
      }
      catch {
        return false
      }
    },
  }
}
