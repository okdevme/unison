import type { RawFormat } from './encoding'

/** A frame of the picture, as `RawSender` takes it (`MirrorEvent` `frame` without its type). */
export interface RawFrame {
  timestamp: number
  width: number
  height: number
  format: RawFormat
  data: ArrayBuffer
  /** When the picture came up (`WallClock`), where the tab knows. */
  up?: number
}

/** A frame of the picture that stays on the GPU: posting it passes a handle of its texture (Chrome). */
export interface BitmapFrame {
  timestamp: number
  width: number
  height: number
  bitmap: ImageBitmap
  /** How long after `timestamp` it was sent, in ms (`RawSender` holds pictures back as the player asks). */
  age: number
  /** How long after their timestamps pictures typically come up, in ms: that changes at times, for good. */
  late: number
}

/** A port to the player gets this first, and is ready once the player's worker answered it. */
export interface Hello {
  hello: true
}

/** The player drew a picture (`RawSender.next`), stamped `drawn`; 0 if it has the next one already. */
export interface Drawn {
  drawn: number
}

/** What the player's picture gets through its port: frames, or a port more frames come through (after a hello). */
export type RelayOutput = RawFrame | BitmapFrame | Hello | { source: MessagePort }
