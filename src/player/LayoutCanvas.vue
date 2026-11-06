<script setup lang="ts">
import type { SlotView } from './player'
import type { Guide, Handle, LayoutData, Rect, Size } from '@/core/layout'
import { useElementSize } from '@vueuse/core'
import { computed, onBeforeUnmount, ref } from 'vue'
import { fit, ratio, snapMove, snapResize, snapTargets, toPx, toUnit } from '@/core/layout'
import { cn } from '@/lib/utils'

/**
 * A layout fitted into the available space, with its slots moved and resized by dragging. Edges and centers snap to
 * the canvas and to the other slots; resizing keeps the picture ratio unless Ctrl is held.
 */
const props = defineProps<{
  layout: LayoutData
  slots: SlotView[]
  /** Editor: empty slots and slot numbers are shown. */
  editor?: boolean
  highlighted: string | null
  pictureRatio: (participantId: string) => number
}>()
const emit = defineEmits<{
  rect: [slotId: string, rect: Rect]
  expand: [slotId: string]
  /** A slot was clicked without moving it. */
  tap: [view: SlotView]
  hover: [view: SlotView | null]
  /** A slot is being moved or resized. */
  interacting: [on: boolean]
}>()

defineSlots<{
  tile: (props: { view: SlotView, rect: Rect, picture: Rect, hovered: boolean }) => unknown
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

/** In the player only slots that show a video are drawn. */
const shown = computed(() => props.slots.filter(v => props.editor || (v.participant && !v.hidden)))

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
let leaveTimer: ReturnType<typeof setTimeout> | null = null

/** Typing into an overlay (e.g. an offset) keeps it open wherever the pointer goes. */
const focusedOverlay = () => !!layer.value?.contains(document.activeElement)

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

const overlay = computed(() => {
  if (!hovered.value || active.value?.moved)
    return null
  return views.value.find(v => v.view.slot.id === hovered.value) ?? null
})

function box(r: Rect) {
  return {
    left: `${r.x}px`,
    top: `${r.y}px`,
    width: `${r.w}px`,
    height: `${r.h}px`,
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
    emit('tap', a.view)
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
        ? 'inset-x-3 h-2'
        : 'inset-y-3 w-2',
    h.includes('n') && (corner ? '-top-1.5' : '-top-1'),
    h.includes('s') && (corner ? '-bottom-1.5' : '-bottom-1'),
    h.includes('w') && (corner ? '-left-1.5' : '-left-1'),
    h.includes('e') && (corner ? '-right-1.5' : '-right-1'),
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
  <div ref="container" class="relative size-full select-none">
    <div class="absolute" :class="editor && 'outline-border rounded-xl bg-black outline'" :style="box(canvas)">
      <div
        v-for="{ view, rect, picture } in views"
        :key="view.slot.id"
        :data-slot-id="view.slot.id"
        class="absolute touch-none"
        :class="active?.moved && active.view.slot.id === view.slot.id ? 'cursor-grabbing' : props.editor ? 'cursor-grab' : 'cursor-default'"
        :style="box(rect)"
        @pointerdown="onPointerDown($event, view, 'move')"
        @pointerenter="enter(view)"
        @pointerleave="leave"
        @dblclick="emit('expand', view.slot.id)"
      >
        <slot v-if="view.participant" name="tile" :view="view" :rect="rect" :picture="picture" :hovered="hovered === view.slot.id" />
        <div
          v-else
          class="border-foreground/25 bg-foreground/5 text-foreground/40 absolute inset-0 flex items-center justify-center rounded-lg border-2 border-dashed text-3xl font-semibold tabular-nums"
        >
          {{ view.index + 1 }}
        </div>
        <div
          v-if="editor && view.participant"
          class="text-foreground pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-black/60 px-1.5 text-xs leading-5 font-medium tabular-nums backdrop-blur-sm"
        >
          {{ view.index + 1 }}
        </div>
        <div
          v-if="hovered === view.slot.id || active?.view.slot.id === view.slot.id"
          class="outline-primary/70 pointer-events-none absolute inset-0 rounded-lg outline-1"
        />
        <template v-if="hovered === view.slot.id || active?.view.slot.id === view.slot.id">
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
        @pointerenter="enter(overlay.view)"
        @pointerleave="leave"
        @focusout="leave"
        @pointerdown="onPointerDown($event, overlay.view, 'move', true)"
      >
        <slot name="overlay" :view="overlay.view" :rect="overlay.rect" :canvas="canvas" />
      </div>
    </div>
  </div>
</template>
