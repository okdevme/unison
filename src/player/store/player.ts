import type { InjectionKey } from 'vue'
import type { PlayerPrefs } from './storage'
import type { Aspect, Rect, Size } from '@/core/layout/geometry'
import type { Order } from '@/core/layout/slots'
import type { Layout, LayoutData, Slot } from '@/core/layout/types'
import type { MirrorIssue, ParticipantView, PlayerHandoff, UiMessage, ViewState } from '@/core/protocol'
import type { ParticipantStatus } from '@/core/types'
import type { Mirror } from '@/player/pictures/mirror'
import { useDebounceFn, useWindowSize } from '@vueuse/core'
import { computed, inject, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from 'vue'
import { autoLayout, newSlotRect } from '@/core/layout/auto'
import { aspectOf, DEFAULT_RATIO, ratio, toUnit } from '@/core/layout/geometry'
import { copyName, untitledName } from '@/core/layout/names'
import { expandSlot, fillSlots, MAX_SLOTS, moveItem, remapOrder, syncOrder } from '@/core/layout/slots'
import { useEmbed } from '@/player/embed'
import { useMirrors } from '@/player/pictures/mirror'
import { useUnison } from '@/ui/useUnison'
import { createDialogs } from './dialogs'
import { LayoutLibrary } from './library'
import { loadLayouts, loadPrefs, saveLayouts, savePrefs, watchLayouts } from './storage'

/** Id of the automatic layout. */
export const AUTO = 'auto'
/** Space between the videos of the automatic layout, px. */
const AUTO_GAP = 8
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
/** Frame step while paused, s. */
const FRAME = 1 / 30

/** Statuses of videos that neither drive nor follow the timeline. Buffering and interrupted videos hold it back. */
const INACTIVE = new Set<ParticipantStatus>([
  'disconnected',
  'awaiting-offset',
  'paused',
  'out-of-range',
  'finished',
])

export function isInactive(status: ParticipantStatus): boolean {
  return INACTIVE.has(status)
}

/** What keeps the picture of a video from showing in the player: its tile shows a notice instead. */
export type TileNotice = MirrorIssue | 'closed' | 'reconnecting' | 'frozen' | 'connecting'

/** The notice of a video's tile, null while it shows its picture. `embedded`: the page player shows its element. */
export function tileNotice(p: ParticipantView, mirror: Mirror | undefined, embedded: boolean): TileNotice | null {
  if (p.status === 'disconnected') {
    return p.tabId === null
      ? 'closed'
      : 'reconnecting'
  }
  if (embedded)
    return null
  if (mirror?.issue)
    return mirror.issue
  if (mirror?.frozen)
    return 'frozen'
  if (!mirror?.stream)
    return 'connecting'
  return null
}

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

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

/**
 * The playhead moves no more often than this, s: each move has the browser put the page together once more, next to the
 * pictures' 60 times a second.
 */
const MIN_PLAYHEAD_STEP = 1 / 4

/**
 * Timeline position between state updates: `now()` exactly, `time` for showing it. `time` moves only when the
 * playhead moves by a device pixel on a timeline as wide as the window, or a second, whichever is sooner: moved in
 * every animation frame, it made Firefox paint the whole player 165 times a second (a few % of the CPU, and as much
 * on the GPU), for a line that moves a pixel every few seconds.
 *
 * It rests while the controls are `hidden`: moves nobody sees change the page as well.
 */
function usePlayhead(state: () => ViewState | null, span: () => number, hidden: () => boolean) {
  const time = ref(0)
  let base = {
    time: 0,
    at: 0,
    rate: 1,
    playing: false,
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const now = () => base.playing
    ? base.time + ((performance.now() - base.at) / 1000) * base.rate
    : base.time
  const update = () => {
    clearTimeout(timer)
    if (hidden())
      return
    const t = now()
    if (!base.playing || base.rate <= 0) {
      time.value = t
      return
    }
    const step = Math.min(1, Math.max(MIN_PLAYHEAD_STEP, span() / Math.max(1, window.innerWidth * devicePixelRatio)))
    const shown = Math.floor(t / step) * step
    time.value = shown
    timer = setTimeout(update, Math.max(MIN_PLAYHEAD_STEP * 1000, (shown + step - t) / base.rate * 1000))
  }
  watch(state, (s) => {
    if (!s)
      return
    base = {
      time: s.timeline,
      at: performance.now(),
      rate: s.rate,
      playing: s.phase === 'playing',
    }
    update()
  })
  watch(hidden, update)
  onBeforeUnmount(() => clearTimeout(timer))
  return { time, now }
}

function createPlayer() {
  /** Set when the player is mounted in the page of a video (the page player). */
  const embed = useEmbed()
  /** What the previous player handed over, until applied. */
  let handedOver: PlayerHandoff | null = null
  /** This player handed its state over to another one, which takes its place: its drafts live on there. */
  const handedOff = ref(false)
  const { state, send } = useUnison({
    player: { embedded: embed?.participantId ?? null },
    onMessage: (message) => {
      if (message.type === 'handoff') {
        handedOff.value = true
        send({
          type: 'player-state',
          state: snapshot(),
        })
      }
      // Only before the first state: a reconnecting player keeps its own.
      else if (message.type === 'restore' && !state.value) {
        handedOver = message.state
      }
    },
  })
  const dialogs = createDialogs()

  const participants = computed(() => state.value?.participants ?? [])
  const byId = computed(() => new Map(participants.value.map(p => [p.id, p])))
  const anchor = computed(() => participants.value.find(p => p.role === 'anchor') ?? null)
  const followers = computed(() => participants.value.filter(p => p.role === 'follower'))
  const mirrors = useMirrors(() => participants.value, embed)

  /** Layouts this tab wrote: their change events are not news. */
  const written: string[] = []
  const library = reactive(new LayoutLibrary([], {
    save: (layouts) => {
      written.push(JSON.stringify(layouts))
      written.splice(0, written.length - 20)
      void saveLayouts(layouts)
    },
    id: newId,
  })) as unknown as LayoutLibrary
  const prefs = reactive<PlayerPrefs>({ layout: AUTO, subtitles: true, mains: {} })
  const ready = ref(false)
  /** Saved layouts as last read from storage. */
  let stored: readonly Layout[] = []
  /** Stored prefs are replaced only once they were loaded. */
  function persistPrefs() {
    if (ready.value)
      void savePrefs(prefs)
  }
  const selected = ref(AUTO)
  /** Layout shown before switching to Auto, to switch back to. */
  const previous = ref<string | null>(null)
  const order = ref<Order>([])
  const hidden = ref<string[]>([])
  const mode = ref<'player' | 'edit'>('player')
  /** The slot list is open in the player: the canvas shows the slots as the editor does. */
  const slotsShown = ref(false)
  /** Slot whose card is hovered, to point out empty slots on the canvas. */
  const hoveredSlot = ref<string | null>(null)
  /**
   * The player hides its controls while idle, and with them inactive and hidden videos: Auto leaves no place for them
   * then. Set by the player mode; dragging a video hides the controls too, but keeps the places.
   */
  const collapsed = ref(false)
  const viewport = useWindowSize()
  const screenAspect = aspectOf(screen.width, screen.height)

  onMounted(async () => {
    const [layouts, storedPrefs] = await Promise.all([
      loadLayouts(),
      loadPrefs(),
    ])
    stored = layouts
    library.sync(layouts)
    Object.assign(prefs, storedPrefs)
    ready.value = true
  })
  // Another player tab saved layouts.
  const unwatch = watchLayouts((layouts) => {
    stored = layouts
    if (!written.includes(JSON.stringify(layouts)))
      library.sync(layouts)
  })
  onBeforeUnmount(unwatch)

  // ------------------------------------------------------------- layouts

  function pictureRatio(id: string): number {
    const m = mirrors.get(id)
    return m && m.width > 0 && m.height > 0
      ? m.width / m.height
      : DEFAULT_RATIO
  }

  /** What the tile of a video shows instead of its picture, if anything. */
  function notice(id: string): TileNotice | null {
    const p = byId.value.get(id)
    return p
      ? tileNotice(p, mirrors.get(id), id === embed?.participantId)
      : null
  }

  /**
   * The video takes no part in the player right now: it doesn't follow the timeline, or its picture can't be shown
   * here. The player hides it along with the controls and fades it until hovered.
   */
  function inactive(id: string): boolean {
    const p = byId.value.get(id)
    return !!p && (isInactive(p.status) || notice(id) !== null)
  }

  const present = (id: string | null): id is string => id !== null && byId.value.has(id)
  /** Videos Auto has room for, hidden ones included: they keep their place, shown like inactive videos. */
  const placed = computed(() => (order.value.filter(present) as string[]).slice(0, MAX_SLOTS))
  /** Placed videos Auto lays out: in a collapsed player, those that are shown. */
  const laidOut = computed(() => (collapsed.value && mode.value === 'player'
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

  /** The player fills the window. */
  const stage = computed<Size>(() => ({
    w: Math.max(1, viewport.width.value),
    h: Math.max(1, viewport.height.value),
  }))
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

  /** Remember a picked layout as the default, for everything and for the current main video. */
  function remember(id: string) {
    if (id !== AUTO && library.pending(id) === 'new')
      return
    prefs.layout = id
    const key = anchor.value?.urlKey
    if (key) {
      prefs.mains[key] = {
        ...memoryOf(key),
        layout: id,
        savedAt: Date.now(),
      }
    }
    persistPrefs()
  }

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

  /** Apply a change to the shown layout, keeping every video in its slot. */
  function change(update: (data: LayoutData) => LayoutData, source?: LayoutData) {
    const id = editable(source)
    const before = library.data(id)!
    const next = update(before)
    library.edit(id, next)
    order.value = fillSlots(remapOrder(order.value, before.slots, next.slots), next.slots.length)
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
    const after = library.data(id)!
    order.value = fillSlots(remapOrder(order.value, before.slots, after.slots), after.slots.length)
  }

  const canUndo = computed(() => !isAuto.value && library.canUndo(selected.value))
  const canRedo = computed(() => !isAuto.value && library.canRedo(selected.value))

  async function saveAs(id = selected.value) {
    const fromAutoLayout = id === AUTO || !library.get(id)
    const data = fromAutoLayout
      ? auto.value
      : library.data(id)!
    const suggested = fromAutoLayout || library.pending(id) === 'new'
      ? data.name
      : copyName(data.name, library.names)
    const name = await dialogs.askName({
      title: 'Save layout as',
      value: fromAutoLayout
        ? untitledName(library.names)
        : suggested,
      action: 'Save',
    })
    if (!name)
      return
    const source = fromAutoLayout
      ? editable()
      : id
    const saved = library.saveAs(source, name)
    selected.value = saved
    remember(saved)
  }

  function save(id = selected.value) {
    if (id === AUTO || !library.get(id))
      return
    if (library.pending(id) === 'new')
      return void saveAs(id)
    library.save(id)
  }

  async function discard(id = selected.value) {
    const data = library.data(id)
    if (!data || library.pending(id) !== 'changed')
      return
    const ok = await dialogs.ask({
      title: 'Discard changes?',
      description: `Unsaved changes to “${data.name}” will be lost.`,
      action: 'Discard',
    })
    if (!ok)
      return
    library.discard(id)
    if (id === selected.value) {
      const after = library.data(id)!
      order.value = fillSlots(remapOrder(order.value, data.slots, after.slots), after.slots.length)
    }
  }

  async function rename(id = selected.value) {
    const data = library.data(id)
    if (!data)
      return
    const name = await dialogs.askName({ title: 'Rename layout', value: data.name, action: 'Rename' })
    if (!name)
      return
    library.rename(id, name)
    if (id === selected.value)
      remember(id)
  }

  function duplicate(id = selected.value) {
    const copy = library.duplicate(id)
    if (copy)
      select(copy)
  }

  /** The automatic layout of the current videos as a new layout shaped like the screen. */
  function createLayout() {
    const id = library.create(fromAuto(autoFor({ w: screen.width, h: screen.height })))
    selected.value = id
  }

  async function removeLayout(id = selected.value) {
    const data = library.data(id)
    if (!data)
      return
    const ok = await dialogs.ask({
      title: 'Delete layout?',
      description: `“${data.name}” will be deleted.`,
      action: 'Delete',
    })
    if (!ok)
      return
    if (id === selected.value)
      select(AUTO)
    if (previous.value === id)
      previous.value = null
    library.remove(id)
  }

  function moveLayout(from: number, to: number) {
    library.move(from, to)
  }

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

  async function confirmRemove(p: ParticipantView): Promise<boolean> {
    if (p.role !== 'anchor' || !followers.value.length)
      return true
    return dialogs.ask({
      title: 'Remove the main video?',
      description: 'All synced videos are removed from Unison as well.',
      action: 'Remove all',
    })
  }

  /** Show the tab of a video for a moment, so that the browser decodes its picture again. */
  function wake(id: string) {
    send({ type: 'wake', participantId: id })
  }

  // --------------------------------------------------------------- session

  let main: string | null | undefined

  function memoryOf(key: string) {
    return prefs.mains[key] ?? {
      layout: prefs.layout,
      order: [],
      hidden: [],
      savedAt: 0,
    }
  }

  /** The layout and arrangement last used with this main video. */
  function restore(key: string | null) {
    const memory = key ? prefs.mains[key] : undefined
    const id = memory?.layout ?? prefs.layout
    selected.value = id === AUTO || library.get(id)
      ? id
      : AUTO
    const free = new Map<string, string[]>()
    for (const p of participants.value) {
      free.set(p.urlKey, [
        ...(free.get(p.urlKey) ?? []),
        p.id,
      ])
    }
    const take = (urlKey: string | null) => (urlKey
      ? free.get(urlKey)?.shift() ?? null
      : null)
    order.value = (memory?.order ?? []).map(take)
    const hiddenKeys = new Set(memory?.hidden ?? [])
    hidden.value = participants.value.filter(p => hiddenKeys.has(p.urlKey)).map(p => p.id)
  }

  /** Carry on where the previous player was. */
  function takeOver(from: PlayerHandoff) {
    library.restore(from.layouts)
    library.sync(stored)
    selected.value = from.selected === AUTO || library.get(from.selected)
      ? from.selected
      : AUTO
    previous.value = from.previous
    mode.value = from.mode
    order.value = [...from.order]
    hidden.value = [...from.hidden]
  }

  function snapshot(): PlayerHandoff {
    // Plain copies: the state is reactive.
    return JSON.parse(JSON.stringify({
      layouts: library.snapshot(),
      selected: selected.value,
      previous: previous.value,
      mode: mode.value,
      order: order.value,
      hidden: hidden.value,
    } satisfies PlayerHandoff)) as PlayerHandoff
  }

  watch([participants, ready], () => {
    if (!ready.value || !state.value)
      return
    const key = anchor.value?.urlKey ?? null
    if (handedOver) {
      main = key
      takeOver(handedOver)
      handedOver = null
    }
    else if (key !== main) {
      main = key
      restore(key)
    }
    const ids = participants.value.map(p => p.id)
    const { order: next, added } = syncOrder(order.value, ids, capacity())
    // State arrives several times a second: only an actual change may touch the arrangement.
    if (next.length !== order.value.length || next.some((id, i) => id !== order.value[i]))
      order.value = next
    if (hidden.value.some(id => !ids.includes(id)))
      hidden.value = hidden.value.filter(id => ids.includes(id))
    // New videos get a slot of their own when the layout has no free one.
    if (!isAuto.value)
      giveSlots(added.filter(id => next.indexOf(id) >= layout.value.slots.length))
  }, { immediate: true })

  const persistArrangement = useDebounceFn(() => {
    const key = anchor.value?.urlKey
    if (!key || !ready.value)
      return
    const urlKey = (id: string | null) => (id && byId.value.get(id)?.urlKey) || null
    prefs.mains[key] = {
      ...memoryOf(key),
      order: order.value.map(urlKey),
      hidden: hidden.value.map(urlKey).filter((k): k is string => k !== null),
      savedAt: Date.now(),
    }
    persistPrefs()
  }, 500)
  watch([order, hidden], persistArrangement, { deep: true })

  // -------------------------------------------------------------- playback

  const phase = computed(() => state.value?.phase ?? 'paused')
  const rate = computed(() => state.value?.rate ?? 1)
  const finished = computed(() => state.value?.finished ?? false)
  /** Timeline span covered by the synced videos. */
  const range = computed(() => {
    let start = 0
    let end = anchor.value?.duration ?? 0
    for (const p of participants.value) {
      if (p.offset === null)
        continue
      start = Math.min(start, p.offset)
      if (p.duration && p.duration > 0)
        end = Math.max(end, p.offset + p.duration)
    }
    return {
      start,
      end: Math.max(start, end),
    }
  })
  const { time: playhead, now } = usePlayhead(
    () => state.value,
    () => range.value.end - range.value.start,
    () => collapsed.value,
  )

  function togglePlay() {
    if (anchor.value) {
      send({
        type: phase.value === 'paused'
          ? 'play'
          : 'pause',
      })
    }
  }

  function seek(time: number) {
    if (anchor.value) {
      send({
        type: 'seek',
        time: clamp(time, range.value.start, range.value.end),
      })
    }
  }

  function stepFrame(direction: 1 | -1) {
    if (phase.value === 'paused')
      seek(now() + direction * FRAME)
  }

  function setRate(value: number) {
    if (anchor.value)
      send({ type: 'set-rate', rate: value })
  }

  function changeSpeed(direction: 1 | -1) {
    const closest = SPEEDS.reduce((best, s, i) => (Math.abs(s - rate.value) < Math.abs(SPEEDS[best] - rate.value)
      ? i
      : best), 0)
    setRate(SPEEDS[clamp(closest + direction, 0, SPEEDS.length - 1)])
  }

  function toggleSubtitles() {
    prefs.subtitles = !prefs.subtitles
    persistPrefs()
  }

  const highlighted = computed(() => state.value?.highlighted ?? null)
  /** Last hover sent: the state echoes it back only later. */
  let hovering: string | null = null

  function hover(id: string | null) {
    if (id === hovering)
      return
    hovering = id
    send({ type: 'hover', participantId: id })
  }

  /** Close the embedded player, back to the page. Unsaved layouts are lost then: asked first. */
  async function close() {
    if (!embed)
      return
    if (library.hasPending && !handedOff.value) {
      const ok = await dialogs.ask({
        title: 'Close the player?',
        description: 'Unsaved layouts will be lost.',
        action: 'Close',
      })
      if (!ok)
        return
    }
    embed.close()
  }

  async function remove(id: string) {
    const p = byId.value.get(id)
    if (p && (await confirmRemove(p)))
      send({ type: 'remove', participantId: id })
  }

  // Reactive, so that templates read refs without `.value`.
  return reactive({
    state,
    send: (message: UiMessage) => send(message),
    dialogs,
    participants,
    anchor,
    followers,
    mirrors,
    embed,
    handedOff,
    library,
    prefs,
    ready,
    mode,
    slotsShown,
    hoveredSlot,
    collapsed,
    selected,
    isAuto,
    auto,
    layout,
    pending,
    slots,
    rows,
    stage,
    screenAspect,
    canUndo,
    canRedo,
    canAddSlot,
    phase,
    rate,
    finished,
    playhead,
    /** The exact timeline position (`playhead` moves in steps), for seeking from. */
    now,
    range,
    highlighted,
    pictureRatio,
    notice,
    inactive,
    select,
    toggleAuto,
    setRect,
    expand,
    addSlot,
    removeSlot,
    reorderSlots,
    setAspect,
    setName,
    undo: () => history('undo'),
    redo: () => history('redo'),
    save,
    saveAs,
    discard,
    rename,
    duplicate,
    createLayout,
    removeLayout,
    moveLayout,
    swapVideos,
    toggleHidden,
    canShowVideo,
    showVideo,
    wake,
    togglePlay,
    seek,
    stepFrame,
    setRate,
    changeSpeed,
    toggleSubtitles,
    hover,
    remove,
    close,
  })
}

export type Player = ReturnType<typeof createPlayer>

const KEY: InjectionKey<Player> = Symbol('player')

export function providePlayer(): Player {
  const player = createPlayer()
  provide(KEY, player)
  return player
}

export function usePlayer(): Player {
  const player = inject(KEY)
  if (!player)
    throw new Error('usePlayer() outside of the player')
  return player
}
