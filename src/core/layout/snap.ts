/** Moving and resizing slots, snapping to the canvas and the other slots. Pure, no DOM. */
import type { Rect, Size } from './geometry'

/** A vertical (`x`) or horizontal (`y`) line something snapped to, in px. */
export interface Guide {
  axis: 'x' | 'y'
  at: number
}

export interface SnapTargets {
  x: number[]
  y: number[]
}

/** Edges and centers of the canvas and of the other slots, all in px. */
export function snapTargets(others: readonly Rect[], box: Size): SnapTargets {
  const x = [0, box.w / 2, box.w]
  const y = [0, box.h / 2, box.h]
  for (const o of others) {
    x.push(o.x, o.x + o.w / 2, o.x + o.w)
    y.push(o.y, o.y + o.h / 2, o.y + o.h)
  }
  return { x, y }
}

/** Smallest shift that puts one of `points` on one of `targets`, if within `threshold`. */
function nearest(points: readonly number[], targets: readonly number[], threshold: number): number | null {
  let best: number | null = null
  for (const p of points) {
    for (const t of targets) {
      const d = t - p
      if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best)))
        best = d
    }
  }
  return best
}

function guides(r: Rect, targets: SnapTargets): Guide[] {
  const result: Guide[] = []
  const on = (points: number[], list: number[], axis: Guide['axis']) => {
    for (const t of new Set(list)) {
      if (points.some(p => Math.abs(p - t) < 0.5))
        result.push({ axis, at: t })
    }
  }
  on([r.x, r.x + r.w / 2, r.x + r.w], targets.x, 'x')
  on([r.y, r.y + r.h / 2, r.y + r.h], targets.y, 'y')
  return result
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export interface Snapped {
  rect: Rect
  guides: Guide[]
}

/** Move a px rect by (dx, dy), snapping its edges and center to `targets` and keeping it inside `box`. */
export function snapMove(start: Rect, dx: number, dy: number, targets: SnapTargets, box: Size, threshold: number): Snapped {
  let x = clamp(start.x + dx, 0, Math.max(0, box.w - start.w))
  let y = clamp(start.y + dy, 0, Math.max(0, box.h - start.h))
  const sx = nearest([x, x + start.w / 2, x + start.w], targets.x, threshold)
  const sy = nearest([y, y + start.h / 2, y + start.h], targets.y, threshold)
  if (sx !== null)
    x = clamp(x + sx, 0, Math.max(0, box.w - start.w))
  if (sy !== null)
    y = clamp(y + sy, 0, Math.max(0, box.h - start.h))
  const rect = { x, y, w: start.w, h: start.h }
  return {
    rect,
    guides: guides(rect, targets),
  }
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export interface ResizeOptions {
  /** Keep this picture ratio (w/h); null resizes freely. */
  lock: number | null
  /** Picture ratio a free resize is drawn to when close to it. */
  magnet: number
  targets: SnapTargets
  box: Size
  threshold: number
  /** Minimal width, px. */
  min: number
}

/** Resize a px rect by dragging `handle` by (dx, dy), snapping moving edges. */
export function snapResize(start: Rect, handle: Handle, dx: number, dy: number, o: ResizeOptions): Snapped {
  const left = handle.includes('w')
  const right = handle.includes('e')
  const top = handle.includes('n')
  const bottom = handle.includes('s')
  const rect = o.lock === null
    ? freeResize(start, { left, right, top, bottom }, dx, dy, o)
    : lockedResize(start, { left, right, top, bottom }, dx, dy, o.lock, o)
  return {
    rect,
    guides: guides(rect, o.targets),
  }
}

interface Edges {
  left: boolean
  right: boolean
  top: boolean
  bottom: boolean
}

function freeResize(start: Rect, e: Edges, dx: number, dy: number, o: ResizeOptions): Rect {
  const minH = o.min / o.magnet
  let x1 = start.x
  let x2 = start.x + start.w
  let y1 = start.y
  let y2 = start.y + start.h
  if (e.left)
    x1 = clamp(x1 + dx, 0, x2 - o.min)
  if (e.right)
    x2 = clamp(x2 + dx, x1 + o.min, o.box.w)
  if (e.top)
    y1 = clamp(y1 + dy, 0, y2 - minH)
  if (e.bottom)
    y2 = clamp(y2 + dy, y1 + minH, o.box.h)

  let snappedX = false
  let snappedY = false
  const snapEdge = (value: number, targets: number[]) => {
    const d = nearest([value], targets, o.threshold)
    return d === null
      ? null
      : value + d
  }
  if (e.left || e.right) {
    const v = snapEdge(e.left ? x1 : x2, o.targets.x)
    if (v !== null) {
      snappedX = true
      if (e.left)
        x1 = clamp(v, 0, x2 - o.min)
      else x2 = clamp(v, x1 + o.min, o.box.w)
    }
  }
  if (e.top || e.bottom) {
    const v = snapEdge(e.top ? y1 : y2, o.targets.y)
    if (v !== null) {
      snappedY = true
      if (e.top)
        y1 = clamp(v, 0, y2 - minH)
      else y2 = clamp(v, y1 + minH, o.box.h)
    }
  }

  // Magnet to the picture ratio: adjust the side that did not snap to anything.
  const w = x2 - x1
  const h = y2 - y1
  const movesY = e.top || e.bottom
  const movesX = e.left || e.right
  if (movesY && !snappedY && Math.abs(h - w / o.magnet) <= o.threshold) {
    const target = w / o.magnet
    if (e.top)
      y1 = clamp(y2 - target, 0, y2)
    else y2 = clamp(y1 + target, y1, o.box.h)
  }
  else if (movesX && !snappedX && Math.abs(w - h * o.magnet) <= o.threshold) {
    const target = h * o.magnet
    if (e.left)
      x1 = clamp(x2 - target, 0, x2)
    else x2 = clamp(x1 + target, x1, o.box.w)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

function lockedResize(start: Rect, e: Edges, dx: number, dy: number, r: number, o: ResizeOptions): Rect {
  const corner = (e.left || e.right) && (e.top || e.bottom)
  if (corner) {
    // The opposite corner stays put.
    const ax = e.left
      ? start.x + start.w
      : start.x
    const ay = e.top
      ? start.y + start.h
      : start.y
    const maxW = Math.min(e.left
      ? ax
      : o.box.w - ax, (e.top
      ? ay
      : o.box.h - ay) * r)
    const wantW = start.w + (e.left
      ? -dx
      : dx)
    const wantH = start.h + (e.top
      ? -dy
      : dy)
    let w = Math.max(wantW, wantH * r)
    // Snap whichever moving edge lands closest to a target.
    const edgeX = e.left
      ? ax - w
      : ax + w
    const edgeY = e.top
      ? ay - w / r
      : ay + w / r
    const sx = nearest([edgeX], o.targets.x, o.threshold)
    const sy = nearest([edgeY], o.targets.y, o.threshold)
    if (sx !== null && (sy === null || Math.abs(sx) <= Math.abs(sy))) {
      w += e.left
        ? -sx
        : sx
    }
    else if (sy !== null) {
      w += (e.top
        ? -sy
        : sy) * r
    }
    w = clamp(w, Math.min(o.min, maxW), maxW)
    const h = w / r
    return {
      x: e.left
        ? ax - w
        : ax,
      y: e.top
        ? ay - h
        : ay,
      w,
      h,
    }
  }

  if (e.left || e.right) {
    // Horizontal edge: the height follows, centered on the original center.
    const ax = e.left
      ? start.x + start.w
      : start.x
    const cy = start.y + start.h / 2
    let w = start.w + (e.left
      ? -dx
      : dx)
    const sx = nearest([
      e.left
        ? ax - w
        : ax + w,
    ], o.targets.x, o.threshold)
    if (sx !== null) {
      w += e.left
        ? -sx
        : sx
    }
    const maxW = Math.min(e.left
      ? ax
      : o.box.w - ax, o.box.h * r)
    w = clamp(w, Math.min(o.min, maxW), maxW)
    const h = w / r
    return {
      x: e.left
        ? ax - w
        : ax,
      y: clamp(cy - h / 2, 0, o.box.h - h),
      w,
      h,
    }
  }

  // Vertical edge: the width follows, centered on the original center.
  const ay = e.top
    ? start.y + start.h
    : start.y
  const cx = start.x + start.w / 2
  let h = start.h + (e.top
    ? -dy
    : dy)
  const sy = nearest([
    e.top
      ? ay - h
      : ay + h,
  ], o.targets.y, o.threshold)
  if (sy !== null) {
    h += e.top
      ? -sy
      : sy
  }
  const maxH = Math.min(e.top
    ? ay
    : o.box.h - ay, o.box.w / r)
  h = clamp(h, Math.min(o.min / r, maxH), maxH)
  const w = h * r
  return {
    x: clamp(cx - w / 2, 0, o.box.w - w),
    y: e.top
      ? ay - h
      : ay,
    w,
    h,
  }
}
