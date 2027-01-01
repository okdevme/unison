import type { MediaRequest, MediaState, ProbeResponse, StateResponse } from '@/core/page/media-protocol'
import { MEDIA_REQUEST, MEDIA_RESPONSE } from '@/core/page/media-protocol'
import { timelineDuration } from './timeline'

/** A video whose page has no adapter for it is asked again after this, ms: its player may not have been ready yet. */
const REPROBE_MS = 3000
/** The page's answer is reused within this, ms: a report reads several of its fields at once. */
const STATE_TTL_MS = 20
/** How long a seek through the page's player may take to reach the element, ms. */
const ADAPTER_SEEK_MS = 2000

/** Asks the page's world synchronously (see `src/core/page/media-protocol.ts`); undefined if nothing answered. */
function ask<T>(target: EventTarget, request: MediaRequest): T | undefined {
  let answer: string | undefined
  const listen = (event: Event) => {
    answer = String((event as CustomEvent<unknown>).detail)
  }
  document.addEventListener(MEDIA_RESPONSE, listen)
  try {
    target.dispatchEvent(new CustomEvent(MEDIA_REQUEST, {
      detail: JSON.stringify(request),
      // Probes are sent to the video, which may be in an open shadow root.
      composed: true,
    }))
  }
  finally {
    document.removeEventListener(MEDIA_RESPONSE, listen)
  }
  if (answer === undefined)
    return undefined
  try {
    return JSON.parse(answer) as T
  }
  catch {
    return undefined
  }
}

let nextId = 1

/**
 * The content a video element plays. Usually the element itself; for players whose element doesn't show the content
 * as it is (Netflix: ads stitched in, seeks that break the player), the page's own player answers instead, through an
 * adapter in the page's world (`src/content/page-world/page-media.ts`). Times are in seconds, durations as the
 * element's are (NaN unknown, Infinity live).
 */
export class Media {
  private cached: { at: number, state: MediaState | null } | null = null
  /** The content's duration as the page's player last told it. */
  private lastDuration: number | null = null
  /** The page's player told where the content is. */
  private told = false
  /** A seek through the page's player counts as one until the element has done it, or until this. */
  private seekUntil = 0

  private constructor(
    readonly video: HTMLVideoElement,
    /** Name of the page's adapter, null when the element is driven directly. */
    readonly adapter: string | null,
    private readonly id: string,
  ) {}

  private static known = new WeakMap<HTMLVideoElement, { media: Media, at: number }>()

  /**
   * The content of `video`, asking its page whether its player has to be used. Once it has to, it always is; until
   * then, the page is asked again after a while, or now if `fresh` (a binding: a wrong answer would break the player).
   */
  static of(video: HTMLVideoElement, fresh = false): Media {
    const known = Media.known.get(video)
    if (known && (known.media.adapter || (!fresh && Date.now() - known.at < REPROBE_MS)))
      return known.media
    const id = `m${nextId++}-${Math.random().toString(36).slice(2, 7)}`
    const probe = ask<ProbeResponse>(video, { op: 'probe', id })
    const media = new Media(video, probe?.ok ? probe.adapter : null, id)
    Media.known.set(video, {
      media,
      at: Date.now(),
    })
    return media
  }

  private state(): MediaState | null {
    if (!this.adapter)
      return null
    const now = performance.now()
    if (this.cached && now - this.cached.at < STATE_TTL_MS)
      return this.cached.state
    const answer = ask<StateResponse>(document, { op: 'state', id: this.id })
    const state = answer?.ok ? answer.state : null
    this.cached = { at: now, state }
    if (state) {
      this.told = true
      if (state.duration !== null)
        this.lastDuration = state.duration
    }
    return state
  }

  get time(): number {
    return this.state()?.time ?? this.video.currentTime
  }

  /** Players streaming as if live (an endless duration) still tell the length on their timeline. */
  get duration(): number {
    // While the page's player doesn't answer for a moment, its element's duration may be another thing altogether.
    const duration = this.state()?.duration ?? this.lastDuration ?? this.video.duration
    // Not for videos yet to load: theirs comes, and the page's timeline may tell of something else until then.
    if (duration !== Infinity)
      return duration
    return timelineDuration(this.video, this.time) ?? duration
  }

  get seeking(): boolean {
    return this.video.seeking || Date.now() < this.seekUntil || !!this.state()?.seeking
  }

  /** The page's player tells where the content is (its element may not show it as it is). */
  get tellsContent(): boolean {
    return !!this.state() || this.told
  }

  /** The page's player tells of an ad; elements tell nothing. */
  get ad(): boolean {
    return !!this.state()?.ad
  }

  /** Through the page's player where it has to be: it may undo it otherwise. */
  play(): Promise<void> {
    this.cached = null
    if (this.adapter && ask<{ ok: boolean }>(document, { op: 'play', id: this.id })?.ok)
      return Promise.resolve()
    return this.video.play()
  }

  pause(): void {
    this.cached = null
    if (this.adapter && ask<{ ok: boolean }>(document, { op: 'pause', id: this.id })?.ok)
      return
    this.video.pause()
  }

  seek(time: number): void {
    this.cached = null
    if (this.adapter) {
      // Never through the element: that is what breaks such players. They get to the element's seek a while later.
      this.seekUntil = Date.now() + ADAPTER_SEEK_MS
      this.video.addEventListener('seeked', () => (this.seekUntil = 0), { once: true })
      ask(document, { op: 'seek', id: this.id, time })
      return
    }
    this.video.currentTime = time
  }
}
