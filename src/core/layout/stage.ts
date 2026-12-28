/** Where the pictures sit that one canvas under the tiles shows (`src/player/pictures/useStage.ts`). Pure, no DOM. */
import type { Rect } from './geometry'

/** A picture on the stage, in device pixels of its canvas. */
export interface Place extends Rect {
  /** The picture's (`showInWorker`). */
  id: number
  /** Of its corners. */
  radius: number
  /** The opacity of the tile, and that of the picture over the tile's black. */
  alpha: number
  dim: number
}

/** What the stage shows, bottom-most picture first, and the size of its canvas in device pixels. */
export interface StageLayout {
  width: number
  height: number
  places: Place[]
}

/** `r` on whole device pixels, in these. */
export function onPixels({ x, y, w, h }: Rect, ratio: number): Rect {
  return {
    x: Math.round(x * ratio),
    y: Math.round(y * ratio),
    w: Math.round(w * ratio),
    h: Math.round(h * ratio),
  }
}

/**
 * Where a picture sits in its slot, on whole device pixels (in these) and with even sides: the tab sends a picture that
 * many pixels large where it can (I420 halves both sides for colour), which then shows pixel for pixel. Placed between
 * pixels or a pixel off in size, it is scaled once more, which blurs it.
 */
export function pictureOnPixels(r: Rect, ratio: number): Rect {
  const even = (side: number) => Math.max(2, Math.round(side * ratio / 2) * 2)
  return {
    ...onPixels(r, ratio),
    w: even(r.w),
    h: even(r.h),
  }
}

/**
 * The opacities to draw a tile with, first its black, then its picture over that: together they cover what is below
 * by `alpha`, like the element of the tile would.
 */
export function layerAlphas({ alpha, dim }: Pick<Place, 'alpha' | 'dim'>): { black: number, picture: number } {
  const picture = alpha * dim
  return {
    black: picture < 1
      ? 1 - (1 - alpha) / (1 - picture)
      : 1,
    picture,
  }
}

/** What both cover, null if nothing. */
export function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x
  const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 0 && h > 0
    ? { x, y, w, h }
    : null
}

/** As an SVG path. */
function outline({ x, y, w, h }: Rect, radius = 0): string {
  const r = Math.min(radius, w / 2, h / 2)
  const corner = (dx: number, dy: number) => r
    ? `a${r} ${r} 0 0 1 ${dx * r} ${dy * r}`
    : ''
  return `M${x + r} ${y}h${w - 2 * r}${corner(1, 1)}v${h - 2 * r}${corner(-1, 1)}h${2 * r - w}${corner(-1, -1)}v${2 * r - h}${corner(1, -1)}z`
}

/** How far around a slot its parts may reach (px). */
const MARGIN = 100

/**
 * The `clip-path` that cuts `holes` out of a slot of this size (px, from its corner), null if none of them touches it.
 * The stage is below all tiles: without the holes, the subtitles and frame of a slot would show over the pictures that
 * cover it.
 */
export function cutOut(size: { w: number, h: number }, holes: (Rect & { radius: number })[]): string | null {
  const area = {
    x: -MARGIN,
    y: -MARGIN,
    w: size.w + 2 * MARGIN,
    h: size.h + 2 * MARGIN,
  }
  const cuts = holes.filter(hole => overlap(area, hole))
  if (!cuts.length)
    return null
  // Even-odd: what two holes share would be drawn again, unless it is cut out as well, and so on for each more.
  const shared: Rect[] = []
  const paths = cuts.map((cut) => {
    const more = shared.map(r => overlap(r, cut)).filter(r => !!r)
    shared.push(cut, ...more)
    return [
      outline(cut, cut.radius),
      ...more.map(r => outline(r)),
    ].join('')
  })
  return `path(evenodd, "${outline(area)}${paths.join('')}")`
}
