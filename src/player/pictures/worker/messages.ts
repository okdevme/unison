import type { StageLayout } from '@/core/layout/stage'
import type { RawFormat } from '@/core/pictures/encoding'

/** Messages to the worker of the `RawPicture`s, about one of them. */
export type RawCommand
  /** `bitmaps`: frames may come as bitmaps that stay on the GPU (`BitmapFrame`), for all pictures of a page or none. */
  = | { type: 'init', canvas: OffscreenCanvas, bitmaps: boolean }
    /**
     * A frame in `format`, its planes one after the other (`rawLayout`); `timestamp`: when the tab showed it, µs of its
     * clock.
     */
    | { type: 'frame', timestamp: number, width: number, height: number, format: RawFormat, data: ArrayBuffer }
    | { type: 'hidden', hidden: boolean }
    /** Which pictures the stage shows and where, instead of their canvases; `canvas`: the stage's, the first time. */
    | { type: 'stage', layout: StageLayout, canvas?: OffscreenCanvas }
    /** A port frames come through as well (`relayPort`), as `frame` messages without their type. */
    | { type: 'port', port: MessagePort }
    /** The picture is gone. */
    | { type: 'close' }

/** `id`: the picture meant. */
export type RawInput = RawCommand & { id: number }

/**
 * Pictures shown so far, and the size of the last; frames taken in (shown or not), for the tab to send more; the
 * pictures the stage shows from now on (`ids`), the others are up to date in their own canvases again; whether the page is
 * to change at every refresh (`setPulse`).
 */
export type RawOutput = { id: number } & (
  | { type: 'shown', shown: number, width: number, height: number }
  | { type: 'ack', timestamp: number, hold: number | null }
  | { type: 'staged', ids: number[] }
  | { type: 'pulse', on: boolean }
)
