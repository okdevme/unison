<script setup lang="ts">
import type { Rect, Size } from '@/core/layout/geometry'
import type { Guide, Handle } from '@/core/layout/snap'
import type { LayoutData } from '@/core/layout/types'
import type { SlotView } from '@/player/store/arrangement'
import { useElementSize } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { fit, isFull, ratio, toPx, toUnit } from '@/core/layout/geometry'
import { snapMove, snapResize, snapTargets } from '@/core/layout/snap'
import { onPixels } from '@/core/layout/stage'
import { cn } from '@/lib/utils'
import { useStage } from '@/player/pictures/useStage'

/**
 * A layout fitted into the available space, with its slots moved and resized by dragging. Edges and centers snap to
 * the canvas and to the other slots; resizing keeps the picture ratio unless Ctrl is held.
 */
const props = defineProps<{
  layout: LayoutData
  slots: SlotView[]
  /** Editor: slots are framed, numbered and can be added with a right click. */
  editor?: boolean
  /** Empty slots, slot numbers and frames of pictures that don't fill their slot are shown, as in the editor. */
  annotated?: boolean
  /** Nothing but the pictures: no pointer, no hover frame. */
  quiet?: boolean
  highlighted: string | null
  /** Slot whose card is hovered elsewhere. */
  highlightedSlot?: string | null
  pictureRatio: (participantId: string) => number
}>()
const emit = defineEmits<{
  rect: [slotId: string, rect: Rect]
  /** A slot, or the space around the slots (null), was double-clicked. */
  dbltap: [slotId: string | null]
  /** A slot was clicked without moving it, or the space around the slots was clicked. */
  tap: []
  /** Editor: a slot is asked for at this point of the canvas, in canvas units. */
  add: [at: { x: number, y: number }]
  hover: [view: SlotView | null]
  /** A slot is being moved or resized. */
  interacting: [on: boolean]
}>()

defineSlots<{
  /** `square`: the slot fills the player, so it has no rounded corners. */
  tile: (props: { view: SlotView, rect: Rect, picture: Rect, hovered: boolean, square: boolean }) => unknown
  /** `canvas` is where the canvas sits in the component, `rect` where the slot sits in the canvas. */
  overlay: (props: { view: SlotView, rect: Rect, canvas: Rect }) => unknown
}>()

const SNAP = 8
const HANDLES: Handle[] = [
  'nw',
  'ne',
  'sw',
  'se',
  'n',
  's',
  'e',
  'w',
]
const CURSORS: Record<Handle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
}
const INTERACTIVE = 'button, a, input, textarea, select, [role="button"], [data-no-drag]'

const container = ref<HTMLElement>()
const { width, height } = useElementSize(container)
const canvas = computed(() => fit({ w: width.value, h: height.value }, ratio(props.layout.aspect)))
const size = computed<Size>(() => ({ w: canvas.value.w, h: canvas.value.h }))

const annotate = computed(() => props.editor || props.annotated)
/** Shows its video; otherwise the slot is drawn empty, if at all. Hidden videos are shown, the tile decides how. */
const playing = (v: SlotView) => !!v.participant
/** In the player only slots that show a video are drawn. */
const shown = computed(() => props.slots.filter(v => annotate.value || playing(v)))

interface Interaction {
  view: SlotView
  kind: 'move' | Handle
  /** Pressed on the slot's overlay: a click there is not a click on the video. */
  overlay: boolean
  start: Rect
  x: number
  y: number
  /** Picture ratio kept while resizing. */
  lock: number
  moved: boolean
  rect: Rect
  guides: Guide[]
}

const active = ref<Interaction | null>(null)
const hovered = ref<string | null>(null)
const layer = ref<HTMLElement>()
const plane = ref<HTMLElement>()
const stageHost = ref<HTMLElement>()
/** Last pointer position over the canvas, to find the slot under it once the slots move. */
let pointer: { x: number, y: number } | null = null
let leaveTimer: ReturnType<typeof setTimeout> | null = null

/** Typing into an overlay (e.g. an offset) keeps it open wherever the pointer goes. */
function focusedOverlay() {
  return !!layer.value?.contains(document.activeElement)
    && !!document.activeElement?.matches('input, textarea, [contenteditable]')
}

function rectOf(view: SlotView): Rect {
  return active.value?.view.slot.id === view.slot.id
    ? active.value.rect
    : toPx(view.slot.rect, size.value)
}

function pictureOf(view: SlotView, rect: Rect): Rect {
  if (!view.participant)
    return { x: 0, y: 0, w: rect.w, h: rect.h }
  return fit({ w: rect.w, h: rect.h }, props.pictureRatio(view.participant.id))
}

const views = computed(() => shown.value.map((view) => {
  const rect = rectOf(view)
  return {
    view,
    rect,
    picture: pictureOf(view, rect),
  }
}))

const { clips } = useStage(stageHost, () => size.value, () => views.value.map(({ view, rect, picture }) => ({
  participantId: view.participant?.id,
  rect,
  picture,
})))

function square(view: SlotView) {
  return !props.editor && isFull(view.slot.rect)
}

/** The picture is letterboxed in its slot. */
function mismatched(rect: Rect, picture: Rect) {
  return Math.abs(rect.w - picture.w) > 1 || Math.abs(rect.h - picture.h) > 1
}

const overlay = computed(() => {
  if (!hovered.value || active.value?.moved)
    return null
  return views.value.find(v => v.view.slot.id === hovered.value) ?? null
})

/**
 * The place of `r`, on whole device pixels: the pictures in it are placed on whole pixels of it (`VideoTile`), and a
 * picture between pixels is scaled once more by the browser, which blurs it.
 */
function box(r: Rect) {
  const { x, y, w, h } = onPixels(r, devicePixelRatio)
  return {
    left: `${x / devicePixelRatio}px`,
    top: `${y / devicePixelRatio}px`,
    width: `${w / devicePixelRatio}px`,
    height: `${h / devicePixelRatio}px`,
  }
}

function enter(view: SlotView) {
  if (leaveTimer)
    clearTimeout(leaveTimer)
  leaveTimer = null
  if (active.value?.moved || hovered.value === view.slot.id || focusedOverlay())
    return
  hovered.value = view.slot.id
  emit('hover', view)
}

/**
 * Done typing into an overlay: it follows the pointer again. Other focus losses don't matter, such as a focused button
 * of an overlay replaced by another one when the pointer enters another slot.
 */
function onFocusOut(e: FocusEvent) {
  if ((e.target as Element | null)?.matches('input, textarea, [contenteditable]'))
    leave()
}

/** Leaving a slot for its overlay keeps it hovered. */
function leave() {
  if (leaveTimer)
    clearTimeout(leaveTimer)
  leaveTimer = setTimeout(() => {
    leaveTimer = null
    if (active.value?.moved || focusedOverlay() || layer.value?.matches(':hover'))
      return
    hovered.value = null
    emit('hover', null)
  }, 0)
}

// Slots that move under a still pointer (expanding, swapping, switching layouts) get no pointerenter.
watch(() => views.value.map(v => `${v.view.slot.id}:${v.rect.x},${v.rect.y},${v.rect.w},${v.rect.h}`).join(' '), () => {
  if (!pointer || active.value)
    return
  const el = document.elementFromPoint(pointer.x, pointer.y)
  if (!el || !container.value?.contains(el) || layer.value?.contains(el))
    return
  const id = el.closest<HTMLElement>('[data-slot-id]')?.dataset.slotId
  const view = shown.value.find(v => v.slot.id === id)
  if (view) {
    enter(view)
  }
  else if (hovered.value && !focusedOverlay()) {
    hovered.value = null
    emit('hover', null)
  }
}, { flush: 'post' })

function track(e: PointerEvent) {
  pointer = { x: e.clientX, y: e.clientY }
}

const around = (e: Event) => e.target === container.value || e.target === plane.value
/** The press started around the slots: a slot dragged or resized there is no click on it. */
let pressedAround = false

function press(e: PointerEvent) {
  pressedAround = around(e)
}

function click(e: MouseEvent, event: 'tap' | 'dbltap') {
  if (!pressedAround || !around(e))
    return
  if (event === 'tap')
    emit('tap')
  else emit('dbltap', null)
}

function onContextMenu(e: MouseEvent) {
  if (!props.editor || layer.value?.contains(e.target as Node))
    return
  e.preventDefault()
  const box = plane.value!.getBoundingClientRect()
  emit('add', {
    x: (e.clientX - box.left) / Math.max(1, box.width),
    y: (e.clientY - box.top) / Math.max(1, box.height),
  })
}

function stop() {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerCancel)
}

function onPointerDown(e: PointerEvent, view: SlotView, kind: 'move' | Handle, overlay = false) {
  if (e.button !== 0 || (e.target as Element | null)?.closest(INTERACTIVE))
    return
  e.preventDefault()
  const start = toPx(view.slot.rect, size.value)
  const lock = view.participant
    ? props.pictureRatio(view.participant.id)
    : start.w / start.h
  active.value = {
    view,
    kind,
    overlay,
    start,
    x: e.clientX,
    y: e.clientY,
    lock,
    moved: false,
    rect: start,
    guides: [],
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
}

function onPointerMove(e: PointerEvent) {
  const a = active.value
  if (!a)
    return
  const dx = e.clientX - a.x
  const dy = e.clientY - a.y
  if (!a.moved) {
    if (Math.hypot(dx, dy) < 4)
      return
    a.moved = true
    emit('interacting', true)
  }
  const others = shown.value.filter(v => v.slot.id !== a.view.slot.id).map(v => toPx(v.slot.rect, size.value))
  const targets = snapTargets(others, size.value)
  const free = e.ctrlKey || e.metaKey
  const result = a.kind === 'move'
    ? snapMove(a.start, dx, dy, targets, size.value, SNAP)
    : snapResize(a.start, a.kind, dx, dy, {
        lock: free ? null : a.lock,
        magnet: a.lock,
        targets,
        box: size.value,
        threshold: SNAP,
        min: Math.max(32, size.value.w * 0.05),
      })
  a.rect = result.rect
  a.guides = result.guides
}

function onPointerUp() {
  const a = active.value
  stop()
  active.value = null
  if (!a)
    return
  if (a.moved) {
    emit('rect', a.view.slot.id, toUnit(a.rect, size.value))
    emit('interacting', false)
  }
  else if (a.kind === 'move' && !a.overlay) {
    emit('tap')
  }
}

function onPointerCancel() {
  const a = active.value
  stop()
  active.value = null
  if (a?.moved)
    emit('interacting', false)
}

onBeforeUnmount(() => {
  stop()
  if (leaveTimer)
    clearTimeout(leaveTimer)
})

function handleClass(h: Handle) {
  const corner = h.length === 2
  return cn(
    'absolute z-10',
    corner
      ? cn('bg-foreground border-background size-3 rounded-full border-2 shadow', !props.editor && 'opacity-0')
      : h === 'n' || h === 's'
        ? 'inset-x-2 h-2'
        : 'inset-y-2 w-2',
    // Inside the slot, so that a slot filling the window keeps them.
    h.includes('n') && (corner ? '-top-1' : 'top-0'),
    h.includes('s') && (corner ? '-bottom-1' : 'bottom-0'),
    h.includes('w') && (corner ? '-left-1' : 'left-0'),
    h.includes('e') && (corner ? '-right-1' : 'right-0'),
  )
}

function guideStyle(g: Guide) {
  return g.axis === 'x'
    ? {
        left: `${g.at}px`,
        top: '0',
        width: '1px',
        height: '100%',
      }
    : {
        top: `${g.at}px`,
        left: '0',
        height: '1px',
        width: '100%',
      }
}
</script>

<template>
  <div
    ref="container"
    class="relative size-full select-none"
    :class="quiet && 'cursor-none'"
    @pointermove="track"
    @pointerleave="pointer = null"
    @pointerdown.capture="press"
    @click="click($event, 'tap')"
    @dblclick="click($event, 'dbltap')"
  >
    <div
      ref="plane"
      class="absolute"
      :class="editor && 'outline-border rounded-xl bg-black outline'"
      :style="box(canvas)"
      @contextmenu="onContextMenu"
    >
      <div ref="stageHost" class="pointer-events-none absolute inset-0" :class="editor && 'overflow-hidden rounded-xl'" />
      <div
        v-for="({ view, rect, picture }, i) in views"
        :key="view.slot.id"
        :data-slot-id="view.slot.id"
        class="absolute touch-none"
        :class="active?.moved && active.view.slot.id === view.slot.id ? 'cursor-grabbing' : quiet ? 'cursor-none' : props.editor ? 'cursor-grab' : 'cursor-default'"
        :style="{ ...box(rect), clipPath: clips[i] ?? undefined }"
        @pointerdown="onPointerDown($event, view, 'move')"
        @pointermove="enter(view)"
        @pointerleave="leave"
        @dblclick="emit('dbltap', view.slot.id)"
      >
        <slot
          v-if="playing(view)"
          name="tile"
          :view="view"
          :rect="rect"
          :picture="picture"
          :hovered="hovered === view.slot.id"
          :square="square(view)"
        />
        <div
          v-else
          :class="cn(
            'border-foreground/25 bg-foreground/5 text-foreground/40 absolute inset-0 flex items-center justify-center rounded-lg border-2 border-dashed text-3xl font-semibold tabular-nums',
            highlightedSlot === view.slot.id && 'border-primary text-primary bg-primary/10',
          )"
        >
          {{ view.index + 1 }}
        </div>
        <template v-if="annotate && playing(view)">
          <div
            v-if="mismatched(rect, picture)"
            class="border-foreground/30 pointer-events-none absolute inset-0 rounded-lg border border-dashed"
          />
          <div
            class="text-foreground pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-black/60 px-1.5 text-xs leading-5 font-medium tabular-nums backdrop-blur-sm"
          >
            {{ view.index + 1 }}
          </div>
        </template>
        <div
          v-if="active?.view.slot.id === view.slot.id || (!quiet && hovered === view.slot.id)"
          class="border-primary/70 pointer-events-none absolute inset-0 border"
          :class="!square(view) && 'rounded-lg'"
        />
        <template v-if="active?.view.slot.id === view.slot.id || (!quiet && hovered === view.slot.id)">
          <div
            v-for="h in HANDLES"
            :key="h"
            :class="handleClass(h)"
            :style="{ cursor: CURSORS[h] }"
            @pointerdown.stop="onPointerDown($event, view, h)"
          />
        </template>
      </div>

      <div
        v-for="(g, i) in active?.guides ?? []"
        :key="i"
        class="bg-primary pointer-events-none absolute z-20"
        :style="guideStyle(g)"
      />

      <!-- Only the overlay's own content takes the pointer; entering it keeps its slot hovered, and pressing it
           outside of its controls moves the slot. -->
      <div
        v-if="overlay"
        ref="layer"
        class="pointer-events-none absolute inset-0 z-30"
        @pointermove="enter(overlay.view)"
        @pointerleave="leave"
        @focusout="onFocusOut"
        @pointerdown="onPointerDown($event, overlay.view, 'move', true)"
      >
        <slot name="overlay" :view="overlay.view" :rect="overlay.rect" :canvas="canvas" />
      </div>
    </div>
  </div>
</template>
