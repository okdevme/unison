/**
 * What the page of a video fed through Media Source Extensions appended to its buffer, for the player to do the same
 * with a video of its own (`src/content/page-world/tap.ts` → `src/player/pictures/copy-picture.ts`). Comes from the
 * page's own world: not to be trusted.
 */
export type CopyOp
  /** The video has another buffer, of this type: what follows is for a new one. */
  = | { op: 'source', type: string }
    /** The page's video has no buffer that can be copied (any more). */
    | { op: 'none' }
    | { op: 'append', data: ArrayBuffer, offset: number, from: number, to: number }
    | { op: 'remove', from: number, to: number }
    | { op: 'type', type: string }
    | { op: 'abort' }
    | { op: 'end' }

/** Where the tab's video is, for the copy to follow. */
export interface CopyClock {
  /** The video's time in seconds at `at` (time of day in ms, `WallClock`), and the rate it goes on at. */
  time: number
  at: number
  rate: number
  /** It stands still at `time`. */
  still: boolean
  /** It has no picture for `time` yet: it seeks, or waits for data. */
  waiting: boolean
}

/** Sent by the content script to the video, in the page's world: `detail` is a `TapRequest` as JSON. */
export const TAP_REQUEST = 'unison:tap'

/**
 * `id` names the answer: a message to the window, `{ unisonTap: id }`, with the port what is appended comes through.
 */
export type TapRequest = { op: 'start', id: string } | { op: 'stop', id: string }
