import type { MediaRequest, MediaState, ProbeResponse, StateResponse } from '@/core/page/media-protocol'
import { AnchoredClock } from '@/core/page/anchored-clock'
import { MEDIA_REQUEST, MEDIA_RESPONSE } from '@/core/page/media-protocol'
import { PlaygraphClock } from '@/core/page/playgraph'

const INSTALLED = Symbol.for('unison.page-media')
/** A pause this close to an ad break that hasn't played is the ad's, s. */
const AD_BREAK_MARGIN = 2
/** Hulu's element and player disagree by more than this: the player moves the content, s. */
const HULU_DISAGREEMENT = 1
/** They disagree, all paused and quiet, for this long: the element runs ahead by another lead now, ms. */
const HULU_RELEAD_MS = 3000
/** A seek through Hulu's player is given up on after this, ms. */
const HULU_SEEK_MS = 10_000

/** A page's own player of one video, for players whose element can't be driven or read as is. */
interface Adapter {
  readonly name: string
  /** Null while the player is gone (closed, reloading). */
  state: () => MediaState | null
  seek: (time: number) => boolean
  play: () => boolean
  pause: () => boolean
}

type AdapterFactory = (video: HTMLVideoElement) => Adapter | null

// ------------------------------------------------------------------ Netflix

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
const netflix: AdapterFactory = (video) => {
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

// ------------------------------------------------------------- Disney+ (BAMTech)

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
const bamtech: AdapterFactory = (video) => {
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

// ----------------------------------------------------------- Paramount+ (Avia)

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
const avia: AdapterFactory = (video) => {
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

// ----------------------------------------------------------------------- Hulu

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
const hulu: AdapterFactory = (video) => {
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

// --------------------------------------------------- Pages that patch their element

/**
 * Pages may replace the element's own `play` and `pause` (or `currentTime`) with their player's (Apple TV: a rate it
 * keeps, with which it plays the element again at once when paused behind its back). Content scripts don't see such
 * changes, made in the page's world: there, the page's versions are called. The element tells the content as it is.
 */
const patched: AdapterFactory = (video) => {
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

const FACTORIES: AdapterFactory[] = [netflix, bamtech, avia, hulu, patched]

/**
 * Runs in the page's main world, where players keep their APIs. Answers the content script about the videos it asks
 * for (see `src/core/page/media-protocol.ts`).
 */
export function installPageMedia(): void {
  const w = window as Window & { [INSTALLED]?: true }
  if (w[INSTALLED])
    return
  w[INSTALLED] = true
  const adapters = new Map<string, Adapter>()
  const reply = (response: unknown) => {
    document.dispatchEvent(new CustomEvent(MEDIA_RESPONSE, {
      detail: JSON.stringify(response),
    }))
  }
  window.addEventListener(MEDIA_REQUEST, (event) => {
    let request: MediaRequest
    try {
      request = JSON.parse(String((event as CustomEvent<unknown>).detail)) as MediaRequest
    }
    catch {
      return
    }
    switch (request.op) {
      case 'probe': {
        const target = event.composedPath()[0]
        let adapter: Adapter | null = null
        if (target instanceof HTMLVideoElement) {
          for (const factory of FACTORIES) {
            try {
              adapter = factory(target)
            }
            catch {
              adapter = null
            }
            if (adapter)
              break
          }
        }
        if (adapter)
          adapters.set(request.id, adapter)
        return reply((adapter
          ? { ok: true, adapter: adapter.name }
          : { ok: false }) satisfies ProbeResponse)
      }
      case 'state': {
        const state = adapters.get(request.id)?.state()
        return reply((state
          ? { ok: true, state }
          : { ok: false }) satisfies StateResponse)
      }
      case 'seek':
        return reply({ ok: adapters.get(request.id)?.seek(request.time) ?? false })
      case 'play':
        return reply({ ok: adapters.get(request.id)?.play() ?? false })
      case 'pause':
        return reply({ ok: adapters.get(request.id)?.pause() ?? false })
      case 'release':
        adapters.delete(request.id)
        return reply({ ok: true })
    }
  }, true)
}
