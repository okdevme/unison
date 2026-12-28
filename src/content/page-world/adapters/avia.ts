import type { AdapterFactory } from './types'
import { PlaygraphClock } from '@/core/page/playgraph'

interface AviaPlayer {
  contentTime: number
  streamTime: number
  contentDuration: number
  isAd: boolean
  seek: (time: number) => unknown
  play: () => unknown
  pause: () => unknown
}

/**
 * Avia (Paramount's player) puts its API on the element, as `player`. Its stream has the ads stitched in (server-side
 * ad insertion): the content position is the element's time less the ads before it, which is how far the player's
 * content time lags its stream time (see `PlaygraphClock`).
 */
export const avia: AdapterFactory = (video) => {
  const player = () => {
    const p = (video as HTMLVideoElement & { player?: Partial<AviaPlayer> }).player
    return p && typeof p.contentTime === 'number' && typeof p.streamTime === 'number' && typeof p.seek === 'function'
      ? p as AviaPlayer
      : null
  }
  if (!player())
    return null
  const clock = new PlaygraphClock()
  video.addEventListener('seeked', () => clock.seeked())
  const call = (action: (p: AviaPlayer) => unknown): boolean => {
    const p = player()
    if (!p)
      return false
    try {
      const result = action(p)
      if (result instanceof Promise)
        result.catch(() => {})
      return true
    }
    catch {
      return false
    }
  }
  return {
    name: 'avia',
    state() {
      const p = player()
      if (!p || !(p.contentDuration > 0) || !Number.isFinite(p.streamTime) || !Number.isFinite(p.contentTime))
        return null
      return {
        ...clock.read({
          now: Date.now(),
          playgraph: p.streamTime,
          segment: p.contentTime,
          element: video.currentTime,
          paused: video.paused,
        }),
        duration: p.contentDuration,
        ad: !!p.isAd,
      }
    },
    seek: time => call((p) => {
      clock.seek(time, Date.now())
      return p.seek(time)
    }),
    play: () => call(p => p.play()),
    pause: () => call(p => p.pause()),
  }
}
