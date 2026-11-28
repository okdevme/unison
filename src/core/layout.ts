/** Player layouts: slot geometry, the automatic layout, snapping and slot bookkeeping. Pure, no DOM. */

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

export interface Slot {
  id: string
  rect: Rect
}

export interface LayoutData {
  name: string
  aspect: Aspect
  /** Bottom-most first: a slot covers the ones before it. */
  slots: Slot[]
}

/** A saved or new layout with its unsaved changes and undo history (see `LayoutLibrary`). */
export interface LayoutEntry {
  id: string
  /** Last saved version, null while the layout was never saved. */
  saved: LayoutData | null
  /** State with unsaved changes, null when there are none. */
  draft: LayoutData | null
  past: LayoutData[]
  future: LayoutData[]
}

export interface Layout extends LayoutData {
  id: string
}

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
/** Maximum slots in a player layout; synced videos remain unlimited. */
export const MAX_SLOTS = 10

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

// ----------------------------------------------------------------- geometry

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

function sum(values: number[]): number {
  return values.reduce((s, v) => s + v, 0)
}

/** Pictures of the given ratios split into `rows` rows, each row as wide as `box`, scaled down to fit. */
function rows(ratios: number[], count: number, box: Size, gap: number): Rect[] {
  const groups: number[][] = []
  let start = 0
  for (let row = 0; row < count; row++) {
    const size = Math.floor(ratios.length / count) + (row < ratios.length % count
      ? 1
      : 0)
    groups.push(ratios.slice(start, start + size))
    start += size
  }
  const natural = groups.map(g => Math.max(0, box.w - gap * (g.length - 1)) / sum(g))
  const available = Math.max(0, box.h - gap * (count - 1))
  const scale = Math.min(1, available / sum(natural))
  const heights = natural.map(h => h * scale)
  let y = (box.h - sum(heights) - gap * (count - 1)) / 2
  const rects: Rect[] = []
  groups.forEach((group, row) => {
    const h = heights[row]
    let x = (box.w - sum(group) * h - gap * (group.length - 1)) / 2
    for (const r of group) {
      rects.push({ x, y, w: r * h, h })
      x += r * h + gap
    }
    y += h + gap
  })
  return rects
}

/**
 * The automatic layout: pictures side by side in order, wrapped into as many rows as cover the most of `box`.
 * Rects are in the units of `box`.
 */
export function autoLayout(ratios: number[], box: Size, gap = 0): Rect[] {
  if (!ratios.length || box.w <= 0 || box.h <= 0)
    return []
  let best: Rect[] = []
  let bestArea = -1
  for (let count = 1; count <= ratios.length; count++) {
    const rects = rows(ratios, count, box, gap)
    const area = sum(rects.map(r => r.w * r.h))
    if (area > bestArea * (1 + 1e-9)) {
      best = rects
      bestArea = area
    }
  }
  return best
}

/** Unit rect for a picture of `pictureRatio` a third of the canvas wide in the bottom-right corner. */
export function newSlotRect(
  canvasRatio: number,
  pictureRatio: number,
  taken: readonly Rect[] = [],
  center?: { x: number, y: number },
): Rect {
  let w = 1 / 3
  let h = (w * canvasRatio) / pictureRatio
  if (h > 0.5) {
    h = 0.5
    w = (h * pictureRatio) / canvasRatio
  }
  if (center) {
    return {
      x: Math.min(Math.max(0, center.x - w / 2), 1 - w),
      y: Math.min(Math.max(0, center.y - h / 2), 1 - h),
      w,
      h,
    }
  }
  const mx = 0.03
  const my = mx * canvasRatio
  let x = 1 - w - mx
  let y = 1 - h - my
  // Shift up-left while another slot already sits exactly there.
  for (let i = 0; i < 8 && taken.some(r => Math.abs(r.x - x) < 0.01 && Math.abs(r.y - y) < 0.01); i++) {
    x = Math.max(0, x - 0.04)
    y = Math.max(0, y - 0.04 * canvasRatio)
  }
  return { x, y, w, h }
}

// ----------------------------------------------------------------- snapping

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

// -------------------------------------------------------------- slot lists

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/**
 * Make the slot at `index` cover the whole canvas. A slot that covered it before swaps place and position in the
 * stacking order with it; otherwise the expanded slot moves to the bottom so that it does not hide the others.
 */
export function expandSlot(slots: readonly Slot[], index: number): Slot[] {
  const target = slots[index]
  if (!target || isFull(target.rect))
    return [...slots]
  const full = slots.findIndex(s => isFull(s.rect))
  if (full >= 0) {
    const next = [...slots]
    next[full] = {
      id: target.id,
      rect: { ...FULL },
    }
    next[index] = {
      id: slots[full].id,
      rect: { ...target.rect },
    }
    return next
  }
  return [
    {
      id: target.id,
      rect: { ...FULL },
    },
    ...slots.filter((_, i) => i !== index),
  ]
}

/** Videos by slot index: `order[i]` plays in slot i, null leaves a slot empty. Indexes past the slots have no slot. */
export type Order = (string | null)[]

function trim(order: Order): Order {
  let end = order.length
  while (end > 0 && order[end - 1] === null)
    end--
  return order.slice(0, end)
}

/** Keep every video in the slot it was in when the slots of a layout change; videos whose slot is gone go last. */
export function remapOrder(order: Order, before: readonly Slot[], after: readonly Slot[]): Order {
  const bySlot = new Map<string, string>()
  order.forEach((id, i) => {
    if (id !== null && before[i])
      bySlot.set(before[i].id, id)
  })
  const next: Order = after.map(s => bySlot.get(s.id) ?? null)
  const placed = new Set(next)
  for (const id of order) {
    if (id !== null && !placed.has(id))
      next.push(id)
  }
  return trim(next)
}

/** Move videos without a slot into empty slots, in order. */
export function fillSlots(order: Order, slots: number): Order {
  const next = [...order]
  for (let i = slots; i < next.length; i++) {
    const id = next[i]
    const free = next.findIndex((v, j) => v === null && j < slots)
    if (id === null || free < 0)
      continue
    next[free] = id
    next[i] = null
  }
  return trim(next)
}

/** Drop videos that are gone and add new ones to the first empty slot (or the end). Returns the new videos too. */
export function syncOrder(order: Order, ids: readonly string[], slots: number): { order: Order, added: string[] } {
  const present = new Set(ids)
  const next: Order = order.map(id => (id !== null && present.has(id)
    ? id
    : null))
  const known = new Set(next)
  const added = ids.filter(id => !known.has(id))
  for (const id of added) {
    const free = next.findIndex((v, i) => v === null && i < slots)
    if (free >= 0)
      next[free] = id
    else next.push(id)
  }
  return {
    order: fillSlots(next, slots),
    added,
  }
}

// ------------------------------------------------------------------ naming

/** "Untitled", then "Untitled 2", "Untitled 3", ... skipping taken names. */
export function untitledName(taken: readonly string[]): string {
  return freeName('Untitled', taken)
}

export function copyName(name: string, taken: readonly string[]): string {
  return freeName(`${name} copy`, taken)
}

function freeName(base: string, taken: readonly string[]): string {
  const names = new Set(taken)
  if (!names.has(base))
    return base
  for (let n = 2; ; n++) {
    if (!names.has(`${base} ${n}`))
      return `${base} ${n}`
  }
}

export function cloneLayout<T extends LayoutData>(layout: T): T {
  return {
    ...layout,
    aspect: { ...layout.aspect },
    slots: layout.slots.map(s => ({
      id: s.id,
      rect: { ...s.rect },
    })),
  }
}

export function sameLayout(a: LayoutData, b: LayoutData): boolean {
  if (a.name !== b.name || a.aspect.w !== b.aspect.w || a.aspect.h !== b.aspect.h || a.slots.length !== b.slots.length)
    return false
  return a.slots.every((s, i) => {
    const o = b.slots[i]
    return s.id === o.id && s.rect.x === o.rect.x && s.rect.y === o.rect.y && s.rect.w === o.rect.w && s.rect.h === o.rect.h
  })
}
