/** Stand-in for `src/player/picture.ts` in the store images: the picture of a mirror is its still. */
import type { StillStream } from './mirror'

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
