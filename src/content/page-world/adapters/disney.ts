import type { AdapterFactory } from './types'
import { AnchoredClock } from '@/core/page/anchored-clock'

interface BamtechHost extends Element {
  mediaPlayer?: {
    timeline?: { info?: { playheadPositionMs?: number, programDurationMs?: number } }
    play: () => unknown
    pause: () => unknown
    seek: (ms: number) => unknown
  }
  stateStore?: { subscribe?: (listener: () => void) => unknown }
  getCurrentInterstitialSession?: () => unknown
}

/**
 * Disney's player (`disney-web-player`, BAMTech's media player) rebuilds its element's timeline on every seek, with
 * slates or ads ahead of the content, and reports an endless duration; the element's own pauses leave the player
 * believing it plays, so it plays no more. Positions come from the player (see `AnchoredClock`), and everything goes
 * through it.
 */
export const disney: AdapterFactory = (video) => {
  let host: BamtechHost | null = null
  for (let el: Element | null = video.parentElement; el && !host; el = el.parentElement) {
    if ((el as BamtechHost).mediaPlayer?.timeline?.info)
      host = el as BamtechHost
  }
  if (!host)
    return null
  const page = host
  const info = () => page.mediaPlayer?.timeline?.info
  const clock = new AnchoredClock()
  let lastPlayhead: number | null = null
  // Read the element's time just as the player tells its position: the two then belong together exactly.
  const told = () => {
    const ms = info()?.playheadPositionMs
    if (typeof ms !== 'number' || ms === lastPlayhead)
      return
    lastPlayhead = ms
    if (!video.seeking && video.readyState >= 2)
      clock.anchorAt(video.currentTime, ms / 1000)
  }
  let subscribed = false
  try {
    subscribed = !!page.stateStore?.subscribe && (page.stateStore.subscribe(told), true)
  }
  catch {}
  video.addEventListener('seeking', () => clock.invalidate())
  const call = (action: (player: NonNullable<BamtechHost['mediaPlayer']>) => unknown): boolean => {
    const player = page.mediaPlayer
    if (!player)
      return false
    try {
      const result = action(player)
      if (result instanceof Promise)
        result.catch(() => {})
      return true
    }
    catch {
      return false
    }
  }
  return {
    name: 'disney',
    state() {
      const timeline = info()
      const playhead = timeline?.playheadPositionMs
      const duration = timeline?.programDurationMs
      if (typeof playhead !== 'number' || !(typeof duration === 'number' && duration > 0))
        return null
      if (!subscribed)
        told()
      let ad = false
      try {
        ad = !!page.getCurrentInterstitialSession?.()
      }
      catch {}
      return {
        ...clock.read(video.currentTime, playhead / 1000, video.seeking),
        duration: duration / 1000,
        ad,
      }
    },
    seek: time => call(player => player.seek(Math.round(time * 1000))),
    play: () => call(player => player.play()),
    pause: () => call(player => player.pause()),
  }
}
