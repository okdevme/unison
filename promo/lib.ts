import type { Ref } from 'vue'
import { useRafFn } from '@vueuse/core'
import { shallowRef } from 'vue'

/** Track an element in scene coordinates, including CSS zoom and late layout changes. */
export function useSceneRect(target: () => Element | null | undefined, root: Ref<HTMLElement | undefined>) {
  const rect = shallowRef<{ x: number, y: number, w: number, h: number } | null>(null)
  useRafFn(() => {
    const el = target()
    if (!el || !root.value) {
      rect.value = null
      return
    }
    const r = el.getBoundingClientRect()
    const s = root.value.getBoundingClientRect()
    const next = {
      x: r.left - s.left,
      y: r.top - s.top,
      w: r.width,
      h: r.height,
    }
    const prev = rect.value
    if (!prev || prev.x !== next.x || prev.y !== next.y || prev.w !== next.w || prev.h !== next.h)
      rect.value = next
  })
  return rect
}

/** Fire `mouseenter` on an element and its ancestors, as when the mouse moves onto it. Tooltips stay closed. */
export function hover(el: Element | null | undefined) {
  for (let node = el ?? null; node; node = node.parentElement)
    node.dispatchEvent(new MouseEvent('mouseenter'))
}
