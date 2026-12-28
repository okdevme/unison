import type { MediaState } from '@/core/page/media-protocol'

/** A page's own player of one video, for players whose element can't be driven or read as is. */
export interface Adapter {
  readonly name: string
  /** Null while the player is gone (closed, reloading). */
  state: () => MediaState | null
  seek: (time: number) => boolean
  play: () => boolean
  pause: () => boolean
}

export type AdapterFactory = (video: HTMLVideoElement) => Adapter | null
