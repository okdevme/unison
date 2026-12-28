/** The slots of a layout, and which video is in which. Pure, no DOM. */
import type { Slot } from './types'
import { FULL, isFull } from './geometry'

/** Maximum slots in a player layout; synced videos remain unlimited. */
export const MAX_SLOTS = 10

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
