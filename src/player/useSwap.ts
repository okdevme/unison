import type { CSSProperties } from 'vue'
import { onBeforeUnmount, ref } from 'vue'

interface Drag {
  from: number
  /** Target under the pointer, other than the dragged one. */
  over: number | null
  x: number
  y: number
  dx: number
  dy: number
}

/**
 * Drag an item by its handle onto a `[data-swap-target="<index>"]` element to swap the two. The dragged item follows
 * the pointer; nothing changes until the drop.
 */
export function useSwap(onSwap: (from: number, to: number) => void) {
  const drag = ref<Drag | null>(null)

  function onMove(e: PointerEvent) {
    const d = drag.value
    if (!d)
      return
    d.dx = e.clientX - d.x
    d.dy = e.clientY - d.y
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-swap-target]')
    const over = target
      ? Number(target.dataset.swapTarget)
      : null
    d.over = over === d.from
      ? null
      : over
  }

  function finish() {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', finish)
    document.documentElement.style.removeProperty('cursor')
    drag.value = null
  }

  function onUp() {
    const d = drag.value
    finish()
    if (d && d.over !== null)
      onSwap(d.from, d.over)
  }

  function onPointerDown(e: PointerEvent, index: number) {
    if (e.button !== 0)
      return
    e.preventDefault()
    drag.value = {
      from: index,
      over: null,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
    }
    document.documentElement.style.cursor = 'grabbing'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', finish)
  }

  function itemStyle(index: number): CSSProperties {
    const d = drag.value
    if (d?.from !== index)
      return {}
    return {
      transform: `translate(${d.dx}px, ${d.dy}px)`,
      position: 'relative',
      zIndex: 10,
      pointerEvents: 'none',
    }
  }

  onBeforeUnmount(finish)

  return { drag, onPointerDown, itemStyle }
}
