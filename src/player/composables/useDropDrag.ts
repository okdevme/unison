import type { CSSProperties } from 'vue'
import { onBeforeUnmount, ref } from 'vue'

interface Drag {
  from: string
  /** Target under the pointer, other than the dragged item. */
  over: string | null
  x: number
  y: number
  dx: number
  dy: number
}

/**
 * Drag an item by its handle onto an element carrying `data-<attribute>="<key>"`. The dragged item follows the
 * pointer; `onDrop` runs with both keys on release over another target, nothing changes before.
 */
export function useDropDrag(attribute: string, onDrop: (from: string, to: string) => void) {
  const drag = ref<Drag | null>(null)
  /**
   * Where targets are looked up: the document, or the shadow root of a player in a page, where the document's hit
   * testing stops at the host.
   */
  let root: DocumentOrShadowRoot = document
  const key = attribute.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())

  function onMove(e: PointerEvent) {
    const d = drag.value
    if (!d)
      return
    d.dx = e.clientX - d.x
    d.dy = e.clientY - d.y
    const over = (root.elementsFromPoint(e.clientX, e.clientY)
      .find(e => e.getAttribute(`data-${attribute}`) != null && e.getAttribute(`data-${attribute}`) !== d.from) as HTMLElement | undefined)
      ?.dataset[key] ?? null
    d.over = over === d.from
      ? null
      : over
  }

  function finish() {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', finish)
    drag.value = null
  }

  function onUp() {
    const d = drag.value
    finish()
    if (d?.over != null)
      onDrop(d.from, d.over)
  }

  function onPointerDown(e: PointerEvent, from: string) {
    if (e.button !== 0)
      return
    e.preventDefault()
    const node = ((e.currentTarget ?? e.target) as Node | null)?.getRootNode()
    root = node instanceof ShadowRoot
      ? node
      : document
    drag.value = {
      from,
      over: null,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', finish)
  }

  function itemStyle(item: string): CSSProperties {
    const d = drag.value
    if (d?.from !== item)
      return {}
    return {
      transform: `translate(${d.dx}px, ${d.dy}px)`,
      position: 'relative',
      zIndex: 10,
    }
  }

  onBeforeUnmount(finish)

  return { drag, onPointerDown, itemStyle }
}
