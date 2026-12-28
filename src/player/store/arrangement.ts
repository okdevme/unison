import type { ComputedRef, Ref } from 'vue'
import type { LayoutLibrary } from './library'
import type { Aspect, Rect, Size } from '@/core/layout/geometry'
import type { Order } from '@/core/layout/slots'
import type { LayoutData, Slot } from '@/core/layout/types'
import type { ParticipantView } from '@/core/protocol'
import { computed, ref } from 'vue'
import { autoLayout, newSlotRect } from '@/core/layout/auto'
import { aspectOf, DEFAULT_RATIO, ratio, toUnit } from '@/core/layout/geometry'
import { untitledName } from '@/core/layout/names'
import { expandSlot, fillSlots, MAX_SLOTS, moveItem, remapOrder } from '@/core/layout/slots'

/** Id of the automatic layout. */
export const AUTO = 'auto'

/** Space between the videos of the automatic layout, px. */
const AUTO_GAP = 8

export interface SlotView {
  slot: Slot
  index: number
  participant: ParticipantView | null
  hidden: boolean
}

/** A slot of the shown layout, or a video the layout has no slot for. */
export interface SlotRow {
  /** Position in the order of the videos. */
  index: number
  slot: Slot | null
  participant: ParticipantView | null
  hidden: boolean
}

const newId = () => crypto.randomUUID()
const autoSlotId = (participantId: string) => `${AUTO}:${participantId}`

export interface ArrangementHost {
  library: LayoutLibrary
  byId: ComputedRef<ReadonlyMap<string, ParticipantView>>
  /** Size of the player, px. */
  stage: Readonly<Ref<Size>>
  /** Auto leaves no place for inactive and hidden videos. */
  collapsed: () => boolean
  /** Width by height of a video's picture. */
  pictureRatio: (id: string) => number
  /** The video takes no part in the player right now. */
  inactive: (id: string) => boolean
  /** Remember a layout as the one picked last. */
  remember: (id: string) => void
}

/** The shown layout, which video is in which of its slots, and all changes to both. */
export function createArrangement(host: ArrangementHost) {
  const { library, byId, stage, collapsed, pictureRatio, inactive, remember } = host

  const selected = ref(AUTO)
  /** Layout shown before switching to Auto, to switch back to. */
  const previous = ref<string | null>(null)
  const order = ref<Order>([])
  const hidden = ref<string[]>([])

  const present = (id: string | null): id is string => id !== null && byId.value.has(id)

  /** Videos Auto has room for, hidden ones included: they keep their place, shown like inactive videos. */
  const placed = computed(() => (order.value.filter(present) as string[]).slice(0, MAX_SLOTS))

  /** Placed videos Auto lays out: in a collapsed player, those that are shown. */
  const laidOut = computed(() => (collapsed()
    ? placed.value.filter(id => !hidden.value.includes(id) && !inactive(id))
    : placed.value))

  /** The automatic layout of the laid out videos for a canvas of `box` px. */
  function autoFor(box: Size): LayoutData {
    const ids = laidOut.value
    const rects = autoLayout(ids.map(pictureRatio), box, AUTO_GAP).map(r => toUnit(r, box))
    return {
      name: 'Auto',
      aspect: aspectOf(box.w, box.h),
      slots: ids.map((id, i) => ({
        id: autoSlotId(id),
        rect: rects[i],
      })),
    }
  }

  const auto = computed(() => autoFor(stage.value))

  const isAuto = computed(() => selected.value === AUTO || !library.get(selected.value))

  const layout = computed<LayoutData>(() => (isAuto.value
    ? auto.value
    : library.data(selected.value)!))

  const pending = computed(() => (isAuto.value
    ? null
    : library.pending(selected.value)))

  const canAddSlot = computed(() => (isAuto.value
    ? order.value.filter(present).length
    : layout.value.slots.length) < MAX_SLOTS)

  const slots = computed<SlotView[]>(() => {
    const ids = isAuto.value ? laidOut.value : order.value
    return layout.value.slots.map((slot, index) => {
      const participant = byId.value.get(ids[index] ?? '') ?? null
      return {
        slot,
        index,
        participant,
        hidden: !!participant && hidden.value.includes(participant.id),
      }
    })
  })

  /** The slots, then every video without one, such as overflow videos in Auto. */
  const rows = computed<SlotRow[]>(() => {
    const row = (index: number, slot: Slot | null): SlotRow => {
      const participant = byId.value.get(order.value[index] ?? '') ?? null
      return {
        index,
        slot,
        participant,
        hidden: !!participant && hidden.value.includes(participant.id),
      }
    }
    if (isAuto.value) {
      const slotted = new Set(placed.value)
      return [
        ...slots.value.map(v => row(order.value.indexOf(v.participant!.id), v.slot)),
        ...order.value.filter(id => present(id) && !slotted.has(id)).map(id => row(order.value.indexOf(id), null)),
      ]
    }
    const length = Math.max(layout.value.slots.length, order.value.length)
    return Array.from({ length }, (_, i) => row(i, layout.value.slots[i] ?? null))
      .filter(r => r.slot || r.participant)
  })

  function capacity(): number {
    return isAuto.value ? MAX_SLOTS : layout.value.slots.length
  }

  // ------------------------------------------------------------- layouts

  function select(id: string) {
    if ((id !== AUTO && !library.get(id)) || id === selected.value)
      return
    if (id === AUTO && !isAuto.value)
      previous.value = selected.value
    selected.value = id
    order.value = fillSlots(order.value, capacity())
    remember(id)
  }

  function toggleAuto() {
    if (!isAuto.value)
      return select(AUTO)
    const back = previous.value && library.get(previous.value)
      ? previous.value
      : library.entries[0]?.id
    if (back)
      select(back)
  }

  /** A new layout showing what Auto shows; the videos keep their places. */
  function fromAuto(source: LayoutData): LayoutData {
    const ids = order.value.filter(present)
    // Keep every video of the source, then others while there is room. Overflow stays available without a slot.
    const kept = new Set(source.slots.map(s => s.id.slice(AUTO.length + 1)))
    for (const id of ids) {
      if (kept.size >= MAX_SLOTS)
        break
      kept.add(id)
    }
    const slotted = ids.filter(id => kept.has(id))
    order.value = [
      ...slotted,
      ...ids.filter(id => !kept.has(id)),
    ]
    const canvas = ratio(source.aspect)
    const rects: Rect[] = []
    const slots = slotted.map((id) => {
      const shown = source.slots.find(s => s.id === autoSlotId(id))
      const rect = shown
        ? { ...shown.rect }
        : newSlotRect(canvas, pictureRatio(id), rects)
      rects.push(rect)
      return {
        id: newId(),
        rect,
      }
    })
    return {
      name: untitledName(library.names),
      aspect: { ...source.aspect },
      slots,
    }
  }

  /** Id of the layout to change. Changing Auto starts a new layout from it. */
  function editable(source = auto.value): string {
    if (!isAuto.value)
      return selected.value
    const id = library.create(fromAuto(source))
    selected.value = id
    return id
  }

  /** Index of a slot of `data`; slots of Auto are found by their video. */
  function slotIndex(data: LayoutData, slotId: string): number {
    if (slotId.startsWith(`${AUTO}:`))
      return order.value.indexOf(slotId.slice(AUTO.length + 1))
    return data.slots.findIndex(s => s.id === slotId)
  }

  /** The shown layout changed: every video stays in its slot. */
  function keepVideos(before: LayoutData, after: LayoutData) {
    order.value = fillSlots(remapOrder(order.value, before.slots, after.slots), after.slots.length)
  }

  /** Apply a change to the shown layout, keeping every video in its slot. */
  function change(update: (data: LayoutData) => LayoutData, source?: LayoutData) {
    const id = editable(source)
    const before = library.data(id)!
    const next = update(before)
    library.edit(id, next)
    keepVideos(before, next)
  }

  function setRect(slotId: string, rect: Rect) {
    change((data) => {
      const index = slotIndex(data, slotId)
      return {
        ...data,
        slots: data.slots.map((s, i) => (i === index
          ? {
              ...s,
              rect: { ...rect },
            }
          : s)),
      }
    })
  }

  function expand(slotId: string) {
    change(data => ({
      ...data,
      slots: expandSlot(data.slots, slotIndex(data, slotId)),
    }))
  }

  function newSlot(data: LayoutData, pictureRatio = DEFAULT_RATIO, center?: { x: number, y: number }): Slot {
    return {
      id: newId(),
      rect: newSlotRect(ratio(data.aspect), pictureRatio, data.slots.map(s => s.rect), center),
    }
  }

  /** A new empty slot on top, centered on `at` (canvas units) if given. */
  function addSlot(at?: { x: number, y: number }) {
    if (!canAddSlot.value)
      return
    change(data => ({
      ...data,
      slots: [
        ...data.slots,
        newSlot(data, DEFAULT_RATIO, at),
      ],
    }))
  }

  /** New slots for videos that have none, at the end. */
  function giveSlots(ids: string[]) {
    ids = ids.slice(0, MAX_SLOTS - layout.value.slots.length)
    if (!ids.length)
      return
    change((data) => {
      let next = data
      for (const id of ids) {
        next = {
          ...next,
          slots: [
            ...next.slots,
            newSlot(next, pictureRatio(id)),
          ],
        }
      }
      return next
    })
    // Each video swaps places with the one in its new slot.
    const start = layout.value.slots.length - ids.length
    const next = [...order.value]
    ids.forEach((id, k) => {
      const from = next.indexOf(id)
      next[from] = next[start + k] ?? null
      next[start + k] = id
    })
    order.value = fillSlots(next, layout.value.slots.length)
  }

  /** Move a slot to the place of another one; its video moves along. */
  function reorderSlots(fromSlotId: string, toSlotId: string) {
    if (fromSlotId === toSlotId)
      return
    change(data => ({
      ...data,
      slots: moveItem(data.slots, slotIndex(data, fromSlotId), slotIndex(data, toSlotId)),
    }))
  }

  /** The video of a removed slot stays in Unison, without a slot. */
  function removeSlot(slotId: string) {
    change((data) => {
      const index = slotIndex(data, slotId)
      return {
        ...data,
        slots: data.slots.filter((_, i) => i !== index),
      }
    })
  }

  function setAspect(aspect: Aspect) {
    // Auto is laid out again for the new shape instead of being stretched.
    const source = isAuto.value
      ? autoFor({ w: stage.value.h * ratio(aspect), h: stage.value.h })
      : undefined
    change(data => ({
      ...data,
      aspect: { ...aspect },
    }), source)
  }

  function setName(name: string) {
    const trimmed = name.trim()
    if (trimmed && trimmed !== layout.value.name)
      change(data => ({ ...data, name: trimmed }))
  }

  function history(action: 'undo' | 'redo') {
    if (isAuto.value)
      return
    const id = selected.value
    const before = library.data(id)!
    library[action](id)
    keepVideos(before, library.data(id)!)
  }

  const canUndo = computed(() => !isAuto.value && library.canUndo(selected.value))

  const canRedo = computed(() => !isAuto.value && library.canRedo(selected.value))

  // -------------------------------------------------------------- videos

  /** Swap the videos at two positions of the order. */
  function swapVideos(a: number, b: number) {
    const next = [...order.value]
    while (next.length <= Math.max(a, b))
      next.push(null)
    const [x, y] = [next[a], next[b]]
    next[a] = y
    next[b] = x
    order.value = fillSlots(next, capacity())
  }

  /**
   * Hide a video in the player, or show it again. A hidden video keeps its slot and playing, and shows like an inactive
   * video: hidden along with the controls, faded until hovered.
   */
  function toggleHidden(id: string) {
    hidden.value = hidden.value.includes(id)
      ? hidden.value.filter(h => h !== id)
      : [...hidden.value, id]
  }

  function canShowVideo(id: string): boolean {
    const index = order.value.indexOf(id)
    if (index < 0 || !present(id))
      return false
    return isAuto.value
      ? placed.value.includes(id) || placed.value.length < MAX_SLOTS
      : index < layout.value.slots.length || canAddSlot.value
  }

  /** Show a video without a slot in a new slot of the layout. */
  function showVideo(id: string) {
    if (!canShowVideo(id))
      return
    if (!isAuto.value && order.value.indexOf(id) >= layout.value.slots.length)
      giveSlots([id])
  }

  return {
    selected,
    previous,
    order,
    hidden,
    isAuto,
    auto,
    autoFor,
    fromAuto,
    layout,
    pending,
    canAddSlot,
    slots,
    rows,
    capacity,
    select,
    toggleAuto,
    editable,
    keepVideos,
    setRect,
    expand,
    addSlot,
    giveSlots,
    reorderSlots,
    removeSlot,
    setAspect,
    setName,
    undo: () => history('undo'),
    redo: () => history('redo'),
    canUndo,
    canRedo,
    swapVideos,
    toggleHidden,
    canShowVideo,
    showVideo,
  }
}

export type Arrangement = ReturnType<typeof createArrangement>
