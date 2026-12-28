import type { AdapterFactory } from './types'
import { AnchoredClock } from '@/core/page/anchored-clock'

/** Hulu's element and player disagree by more than this: the player moves the content, s. */
const HULU_DISAGREEMENT = 1
/** They disagree, all paused and quiet, for this long: the element runs ahead by another lead now, ms. */
const HULU_RELEAD_MS = 3000
/** A seek through Hulu's player is given up on after this, ms. */
const HULU_SEEK_MS = 10_000

interface HuluSitePlayer {
  getContentPlayerRef?: () => unknown
  getCurrentTime?: () => number
  play: () => unknown
  pause: () => unknown
  seek: (time: number) => unknown
}

/**
 * Hulu's player keeps a play state of its own and plays its element again some seconds after it was paused behind its
 * back: plays, pauses and seeks go through it. Its element runs ahead of the content (by where its stream starts, some
 * 5 s), and its seeks pass through other positions first: the content position is the player's, anchored to the
 * element's time when the player updates it (see `AnchoredClock`). Ads play in another element.
 */
export const hulu: AdapterFactory = (video) => {
  let known: HuluSitePlayer | null = null
  const site = () => {
    try {
      const player = (window as unknown as { DashPlayer?: { getSitePlayer?: () => HuluSitePlayer | null } })
        .DashPlayer
        ?.getSitePlayer
        ?.()
      // The content's element or one around it; not its ad's, intro's or a preview's. The video may have left it since
      // (the Unison Player shows it in its own): the player found then.
      const ref = player?.getContentPlayerRef?.()
      if (player && ref instanceof Node && (ref === video || ref.contains(video)))
        known = player
      return player && player === known
        ? player
        : null
    }
    catch {
      return null
    }
  }
  if (!site())
    return null
  const playhead = () => {
    try {
      const time = site()?.getCurrentTime?.()
      return typeof time === 'number' && Number.isFinite(time)
        ? time
        : null
    }
    catch {
      return null
    }
  }
  const clock = new AnchoredClock()
  let lastPlayhead: number | null = null
  /** The player's position as last seen, and when it last changed. */
  let seenPlayhead: number | null = null
  let playheadAt = 0
  /** How far the element runs ahead of the content, as last anchored. */
  let lead: number | null = null
  const anchor = (time: number) => {
    clock.anchorAt(video.currentTime, time)
    lead = video.currentTime - time
  }
  // The player updates its position as the element tells its time: read together then, they belong together.
  video.addEventListener('timeupdate', () => {
    const time = playhead()
    if (time === null || time === lastPlayhead)
      return
    lastPlayhead = seenPlayhead = time
    playheadAt = Date.now()
    if (!video.seeking && video.readyState >= 2)
      anchor(time)
  })
  video.addEventListener('seeking', () => clock.invalidate())
  /**
   * The element and the player disagree: the player moves the content, pausing its element at other positions on the
   * way. Unless it all stays so, paused, for a while: the stream starts elsewhere now (reloaded).
   */
  const moving = (time: number): boolean => {
    if (lead === null || Math.abs(video.currentTime - lead - time) < HULU_DISAGREEMENT)
      return false
    if (video.paused && !video.seeking && video.readyState >= 2 && Date.now() - playheadAt > HULU_RELEAD_MS) {
      anchor(time)
      return false
    }
    return true
  }
  /** A seek of Unison's under way. */
  let seeking: { from: number, to: number, at: number } | null = null
  const adVideo = () => {
    const ad = document.getElementById('ad-video-player')
    return ad instanceof HTMLVideoElement && ad !== video && !ad.paused && !ad.ended
  }
  const call = (action: (p: HuluSitePlayer) => unknown): boolean => {
    const p = site()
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
    name: 'hulu',
    state() {
      const time = playhead()
      if (time === null)
        return null
      if (time !== seenPlayhead) {
        seenPlayhead = time
        playheadAt = Date.now()
      }
      // A seek of Unison's goes there, though the player still tells where it was for a while.
      if (seeking) {
        const there = Math.abs(time - seeking.to) < HULU_DISAGREEMENT
        const elsewhere = !there && Math.abs(time - seeking.from) >= HULU_DISAGREEMENT
        if (Date.now() - seeking.at > HULU_SEEK_MS || elsewhere || (there && !video.seeking && !moving(time))) {
          seeking = null
        }
        else {
          return {
            time: seeking.to,
            seeking: true,
            duration: null,
            ad: adVideo(),
          }
        }
      }
      const position = clock.read(video.currentTime, time, video.seeking)
      return {
        time: position.time,
        seeking: position.seeking || moving(time),
        // Its element's is endless: the page's timeline tells it.
        duration: null,
        ad: adVideo(),
      }
    },
    seek(time) {
      const from = playhead()
      if (from !== null) {
        seeking = {
          from,
          to: time,
          at: Date.now(),
        }
      }
      clock.invalidate()
      return call(p => p.seek(time))
    },
    play: () => call(p => p.play()),
    pause: () => call(p => p.pause()),
  }
}
