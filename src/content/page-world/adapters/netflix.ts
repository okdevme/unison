import type { AdapterFactory } from './types'
import { PlaygraphClock } from '@/core/page/playgraph'

/** A pause this close to an ad break that hasn't played is the ad's, s. */
const AD_BREAK_MARGIN = 2

interface NetflixPlayer {
  getElement: () => Element | null
  getCurrentTime: () => number
  getSegmentTime: () => number
  getDuration: () => number
  seek: (ms: number) => void
  play: () => void
  pause: () => void
  getAdManager?: () => {
    getPresentingAdBreak?: () => unknown
    getAds?: () => { locationMs?: number, hasPlayed?: boolean }[]
  } | null
}

interface NetflixPlayerApi {
  getAllPlayerSessionIds: () => string[]
  getVideoPlayerBySessionId: (id: string) => NetflixPlayer | null
}

function netflixApi(): NetflixPlayerApi | null {
  try {
    const app = (window as unknown as {
      netflix?: { appContext?: { state?: { playerApp?: { getAPI?: () => { videoPlayer?: NetflixPlayerApi } } } } }
    }).netflix?.appContext?.state?.playerApp
    return app?.getAPI?.().videoPlayer ?? null
  }
  catch {
    return null
  }
}

/**
 * Netflix breaks (error M7375) as soon as `currentTime` is set: seeks, plays and pauses go through its player. Its element
 * plays the content with the ads played so far stitched in (see `PlaygraphClock`), in windows of its own length.
 */
export const netflix: AdapterFactory = (video) => {
  if (!/(?:^|\.)netflix\.com$/.test(location.hostname) || !netflixApi())
    return null
  let session: string | null = null
  const player = (): NetflixPlayer | null => {
    const api = netflixApi()
    if (!api)
      return null
    let ids: string[]
    try {
      ids = api.getAllPlayerSessionIds()
    }
    catch {
      return null
    }
    // The video may have left the player's element (the Unison Player shows it in its own): keep its session.
    for (const id of ids) {
      const p = api.getVideoPlayerBySessionId(id)
      if (p?.getElement()?.contains(video)) {
        session = id
        return p
      }
    }
    if (session && ids.includes(session))
      return api.getVideoPlayerBySessionId(session)
    return ids.length === 1
      ? api.getVideoPlayerBySessionId(ids[0])
      : null
  }
  if (!player())
    return null
  const clock = new PlaygraphClock()
  video.addEventListener('seeked', () => clock.seeked())
  // The player pauses the content at an ad break a moment before it presents the ad, and for good in a hidden tab,
  // where it plays no ads: that pause is the ad's. Unless something else paused it there (`commanded`).
  let lastTime = 0
  let breaks: { locationMs?: number, hasPlayed?: boolean }[] = []
  let heldAtBreak = false
  let commanded = false
  video.addEventListener('pause', () => {
    heldAtBreak = !commanded && breaks.some(b => !b.hasPlayed && b.locationMs !== undefined
      && Math.abs(b.locationMs / 1000 - lastTime) < AD_BREAK_MARGIN)
    commanded = false
  })
  video.addEventListener('play', () => {
    heldAtBreak = false
    commanded = false
  })
  video.addEventListener('seeking', () => (heldAtBreak = false))
  return {
    name: 'netflix',
    state() {
      const p = player()
      if (!p)
        return null
      try {
        const playgraph = p.getCurrentTime() / 1000
        const segment = p.getSegmentTime() / 1000
        const duration = p.getDuration() / 1000
        if (!Number.isFinite(playgraph) || !Number.isFinite(segment) || !(duration > 0))
          return null
        const ads = p.getAdManager?.()
        const position = clock.read({
          now: Date.now(),
          playgraph,
          segment,
          element: video.currentTime,
          paused: video.paused,
        })
        lastTime = position.time
        breaks = ads?.getAds?.() ?? []
        return {
          ...position,
          duration,
          ad: !!ads?.getPresentingAdBreak?.() || (heldAtBreak && video.paused),
        }
      }
      catch {
        return null
      }
    },
    seek(time) {
      const p = player()
      if (!p)
        return false
      try {
        p.seek(Math.round(time * 1000))
        clock.seek(time, Date.now())
        return true
      }
      catch {
        return false
      }
    },
    // Through the player too: it plays again an element paused behind its back.
    play() {
      const p = player()
      if (!p)
        return false
      try {
        p.play()
        return true
      }
      catch {
        return false
      }
    },
    pause() {
      const p = player()
      if (!p)
        return false
      try {
        commanded = true
        p.pause()
        return true
      }
      catch {
        return false
      }
    },
  }
}
