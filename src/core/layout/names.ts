/** Naming, copying and comparing layouts. Pure, no DOM. */
import type { LayoutData } from './types'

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
