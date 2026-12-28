/** Rectangles and aspect ratios of player layouts. Pure, no DOM. */

/** Slot rectangle normalized to the layout canvas: 0..1 on both axes. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Size {
  w: number
  h: number
}

/** Aspect ratio as a pair, e.g. 16:9. */
export interface Aspect {
  w: number
  h: number
}

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }

export const ASPECT_PRESETS: readonly Aspect[] = [
  { w: 16, h: 9 },
  { w: 16, h: 10 },
  { w: 21, h: 9 },
  { w: 32, h: 9 },
  { w: 4, h: 3 },
  { w: 3, h: 2 },
  { w: 1, h: 1 },
  { w: 9, h: 16 },
]

/** Picture ratio assumed until a video reports its size. */
export const DEFAULT_RATIO = 16 / 9

export function ratio(a: Aspect): number {
  return a.w / a.h
}

function preset(r: number, tolerance: number): Aspect | undefined {
  return ASPECT_PRESETS.find(p => Math.abs(ratio(p) / r - 1) < tolerance)
}

function gcd(a: number, b: number): number {
  return b
    ? gcd(b, a % b)
    : a
}

/** Aspect of a `width`×`height` area: a popular preset when it matches, else the exact reduced fraction. */
export function aspectOf(width: number, height: number): Aspect {
  const known = preset(width / height, 0.005)
  if (known)
    return { ...known }
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const d = gcd(w, h)
  return { w: w / d, h: h / d }
}

/** Popular names win for close ratios: a 64:27 ultrawide screen is "21:9". */
export function aspectLabel(a: Aspect): string {
  const known = preset(ratio(a), 0.03)
  if (known)
    return `${known.w}:${known.h}`
  if (Number.isInteger(a.w) && Number.isInteger(a.h) && a.w <= 21 && a.h <= 21)
    return `${a.w}:${a.h}`
  return `${ratio(a).toFixed(2)}:1`
}

export function sameAspect(a: Aspect, b: Aspect): boolean {
  return Math.abs(ratio(a) / ratio(b) - 1) < 1e-3
}

/** Largest rectangle of ratio `r` (w/h) centered in `box`. */
export function fit(box: Size, r: number): Rect {
  const w = Math.max(0, Math.min(box.w, box.h * r))
  const h = r > 0
    ? w / r
    : 0
  return {
    x: (box.w - w) / 2,
    y: (box.h - h) / 2,
    w,
    h,
  }
}

export function toPx(r: Rect, box: Size): Rect {
  return {
    x: r.x * box.w,
    y: r.y * box.h,
    w: r.w * box.w,
    h: r.h * box.h,
  }
}

export function toUnit(r: Rect, box: Size): Rect {
  return {
    x: r.x / box.w,
    y: r.y / box.h,
    w: r.w / box.w,
    h: r.h / box.h,
  }
}

const FULL_EPSILON = 0.005

export function isFull(r: Rect): boolean {
  return Math.abs(r.x) < FULL_EPSILON
    && Math.abs(r.y) < FULL_EPSILON
    && Math.abs(r.w - 1) < FULL_EPSILON
    && Math.abs(r.h - 1) < FULL_EPSILON
}
