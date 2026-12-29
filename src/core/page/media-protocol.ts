/**
 * Talking to a page's own player, in the page's main world (`src/content/page-world/page-media.ts`), from the content
 * script (`src/content/video/media.ts`). Requests and answers are DOM events with JSON text: they reach both worlds,
 * and dispatching them is synchronous, so an answer is there as soon as the request returns.
 */

/**
 * Sent by the content script: `detail` is a `MediaRequest` as JSON. Probes go to the video, the rest to the document.
 */
export const MEDIA_REQUEST = 'unison:media-request'
/** Sent back by the page's world, on the document: `detail` is the answer as JSON. */
export const MEDIA_RESPONSE = 'unison:media-response'

export type MediaRequest
  /** Whether the page's player drives the video the request is dispatched to; it is called `id` from then on. */
  = | { op: 'probe', id: string }
    | { op: 'state', id: string }
    | { op: 'seek', id: string, time: number }
    | { op: 'play', id: string }
    | { op: 'pause', id: string }
    | { op: 'release', id: string }

/** The content of a video as its page's player tells it, which its element may not (ads stitched in, windowed MSE). */
export interface MediaState {
  /** Position in the content, seconds. */
  time: number
  /** Length of the content, seconds; null when the player doesn't tell it (the element's, or the page's timeline). */
  duration: number | null
  /** An ad is playing instead of the content. */
  ad: boolean
  /** The player moves to another position, which the element hasn't reached yet. */
  seeking: boolean
}

export type ProbeResponse = { ok: true, adapter: string } | { ok: false }
export type StateResponse = { ok: true, state: MediaState } | { ok: false }
