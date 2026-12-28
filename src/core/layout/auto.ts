/** Where videos and new slots go on their own. Pure, no DOM. */
import type { Rect, Size } from './geometry'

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
