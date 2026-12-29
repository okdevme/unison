/** Stand-in for `src/player/pictures/picture.ts` in the store images: the picture of a mirror is its still. */
import type { StillStream } from './mirror'
import { shallowRef } from 'vue'

/** Pictures tabs send as frames, and the canvas several of them share: there are none here. */
export class RawPicture {
  readonly id = null
}
export const stage = shallowRef<HTMLCanvasElement | null>(null)
export const staged = shallowRef<ReadonlySet<number>>(new Set())
export function showOnStage(): void {}

const pictures = new Map<string, HTMLElement>()

export function pictureFor(stream: MediaStream): HTMLElement {
  const { still } = stream as unknown as StillStream
  let el = pictures.get(still)
  if (!el) {
    const img = document.createElement('img')
    img.src = still
    img.className = 'size-full object-cover'
    img.draggable = false
    pictures.set(still, el = img)
  }
  return el
}
