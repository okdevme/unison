import type { CSSProperties, Ref } from 'vue'
import { onBeforeUnmount, ref } from 'vue'

export interface SortableOptions {
  axis: 'x' | 'y'
  /** An item was dropped at another position. */
  onMove: (from: number, to: number) => void
  /** Called with the dragged index, and with null once the drag ends. */
  onDrag?: (index: number | null) => void
}

/** Movement before a press turns into a drag, px. */
const THRESHOLD = 5
/** Distance from the list edge that scrolls it while dragging, px. */
const EDGE = 48
/** Elements inside an item that keep their own pointer behavior, unless marked `data-drag`. */
const INTERACTIVE = 'button, a, input, textarea, select, [role="button"], [role="menuitem"], [data-no-drag]'

interface Drag {
  from: number
  to: number
  pointer: number
  start: number
  scroll: number
  rects: DOMRect[]
  /** Size of the dragged item along the axis, including the gap to its neighbor. */
  step: number
  delta: number
}

/**
 * Reorder the `[data-sortable]` children of `list` by dragging them with the pointer. The dragged item follows the
 * pointer and the others make room; the list changes once, on drop.
 */
export function useSortable(list: Ref<HTMLElement | null>, options: SortableOptions) {
  const drag = ref<Drag | null>(null)
  let press: { index: number, x: number, y: number } | null = null
  let frame = 0

  const coordinate = (e: { clientX: number, clientY: number }) => (options.axis === 'x'
    ? e.clientX
    : e.clientY)
  const scrollOf = (el: HTMLElement) => (options.axis === 'x'
    ? el.scrollLeft
    : el.scrollTop)
  const items = () => [
    ...(list.value?.querySelectorAll<HTMLElement>(':scope > [data-sortable]') ?? []),
  ]

  function target(d: Drag): number {
    const startOf = (r: DOMRect) => (options.axis === 'x'
      ? r.left
      : r.top)
    const sizeOf = (r: DOMRect) => (options.axis === 'x'
      ? r.width
      : r.height)
    const dragged = d.rects[d.from]
    const center = startOf(dragged) + sizeOf(dragged) / 2 + d.delta
    let to = 0
    d.rects.forEach((r, i) => {
      if (i !== d.from && startOf(r) + sizeOf(r) / 2 < center)
        to++
    })
    return to
  }

  function update(pointer: number) {
    const d = drag.value
    if (!d || !list.value)
      return
    d.pointer = pointer
    d.delta = pointer - d.start + scrollOf(list.value) - d.scroll
    d.to = target(d)
  }

  /** Scroll the list while the pointer is near one of its ends. */
  function autoScroll() {
    const d = drag.value
    const el = list.value
    if (!d || !el)
      return
    const box = el.getBoundingClientRect()
    const [low, high] = options.axis === 'x'
      ? [box.left, box.right]
      : [box.top, box.bottom]
    const speed = d.pointer < low + EDGE
      ? -(low + EDGE - d.pointer)
      : d.pointer > high - EDGE
        ? d.pointer - (high - EDGE)
        : 0
    if (speed) {
      if (options.axis === 'x')
        el.scrollLeft += speed / 4
      else el.scrollTop += speed / 4
      update(d.pointer)
    }
    frame = requestAnimationFrame(autoScroll)
  }

  function begin(index: number, pointer: number) {
    const rects = items().map(el => el.getBoundingClientRect())
    const r = rects[index]
    if (!r || !list.value)
      return
    const next = rects[index + 1] ?? rects[index - 1]
    const size = options.axis === 'x'
      ? r.width
      : r.height
    const gap = next
      ? Math.abs(options.axis === 'x'
        ? next.left - r.left
        : next.top - r.top) - size
      : 0
    drag.value = {
      from: index,
      to: index,
      pointer,
      start: pointer,
      scroll: scrollOf(list.value),
      rects,
      step: size + Math.max(0, gap),
      delta: 0,
    }
    options.onDrag?.(index)
    frame = requestAnimationFrame(autoScroll)
  }

  function onMove(e: PointerEvent) {
    if (!drag.value && press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > THRESHOLD)
      begin(press.index, coordinate({ clientX: press.x, clientY: press.y }))
    if (drag.value)
      update(coordinate(e))
  }

  function finish() {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    cancelAnimationFrame(frame)
    press = null
  }

  function onUp() {
    const d = drag.value
    finish()
    if (!d)
      return
    // The press ends in a click on the item: it must not count as one.
    const swallow = (e: MouseEvent) => e.stopPropagation()
    window.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }))
    drag.value = null
    options.onDrag?.(null)
    if (d.to !== d.from)
      options.onMove(d.from, d.to)
  }

  function onPointerDown(e: PointerEvent, index: number) {
    const hit = (e.target as Element | null)?.closest(INTERACTIVE)
    if (e.button !== 0 || (hit && !hit.hasAttribute('data-drag')))
      return
    press = { index, x: e.clientX, y: e.clientY }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  function itemStyle(index: number): CSSProperties {
    const d = drag.value
    if (!d)
      return {}
    const axis = options.axis === 'x'
      ? 'X'
      : 'Y'
    if (index === d.from) {
      return {
        transform: `translate${axis}(${d.delta}px)`,
        zIndex: 10,
        position: 'relative',
        pointerEvents: 'none',
      }
    }
    let shift = 0
    if (d.from < d.to && index > d.from && index <= d.to)
      shift = -d.step
    else if (d.from > d.to && index >= d.to && index < d.from)
      shift = d.step
    return { transform: `translate${axis}(${shift}px)`, transition: 'transform 150ms ease' }
  }

  onBeforeUnmount(finish)

  return { drag, onPointerDown, itemStyle }
}
