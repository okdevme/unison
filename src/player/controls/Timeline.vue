<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import { formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { usePlayer } from '@/player/store/player'
import { laneColor } from './colors'

/** The shared timeline with a lane per video showing where it plays. Hovering tells every video's position. */
const player = usePlayer()
const area = ref<HTMLElement>()
const tooltip = ref<HTMLElement>()
const tooltipSize = useElementSize(tooltip, undefined, { box: 'border-box' })
const hoverX = ref<number | null>(null)
/** Timeline position under the pointer while dragging, and until the seek shows up. */
const scrub = ref<number | null>(null)
let dragging = false
let settle: ReturnType<typeof setTimeout> | null = null

const span = computed(() => Math.max(0.001, player.range.end - player.range.start))

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

function fraction(t: number) {
  return clamp((t - player.range.start) / span.value, 0, 1)
}

function timeAt(clientX: number) {
  const r = area.value!.getBoundingClientRect()
  return player.range.start + clamp((clientX - r.left) / Math.max(1, r.width), 0, 1) * span.value
}

const position = computed(() => fraction(scrub.value ?? player.playhead))

const lanes = computed(() => player.participants.flatMap((p, i) => {
  if (p.offset === null || !p.duration || p.duration <= 0)
    return []
  const start = fraction(p.offset)
  const width = fraction(p.offset + p.duration) - start
  return [
    {
      id: p.id,
      start,
      width,
      scrubWidth: clamp(position.value - start, 0, width),
      color: laneColor(i),
    },
  ]
}).toReversed())

const hover = computed(() => {
  if (hoverX.value === null || !area.value)
    return null
  const time = timeAt(hoverX.value)
  const r = area.value.getBoundingClientRect()
  const videos = player.participants.flatMap((p, i) => {
    if (p.offset === null)
      return []
    const local = time - p.offset
    if (local < 0 || (p.duration && p.duration > 0 && local > p.duration))
      return []
    return [
      {
        id: p.id,
        title: p.title || 'Video',
        local,
        color: laneColor(i),
      },
    ]
  })
  return {
    time,
    x: clamp(hoverX.value - r.left, 0, r.width),
    width: r.width,
    videos,
  }
})

function down(e: PointerEvent) {
  if (!player.anchor || e.button !== 0)
    return
  dragging = true
  if (settle)
    clearTimeout(settle)
  scrub.value = timeAt(e.clientX)
  area.value!.setPointerCapture(e.pointerId)
}

function move(e: PointerEvent) {
  hoverX.value = e.clientX
  if (dragging)
    scrub.value = timeAt(e.clientX)
}

function up() {
  if (!dragging || scrub.value === null)
    return
  dragging = false
  player.seek(scrub.value)
  // Hold the new position until the timeline reports it.
  settle = setTimeout(() => (scrub.value = null), 1000)
}

watch(() => player.playhead, (t) => {
  if (!dragging && scrub.value !== null && Math.abs(t - scrub.value) < 0.5) {
    scrub.value = null
    if (settle)
      clearTimeout(settle)
  }
})

/** The slider keeps the arrow keys while focused, so it moves the timeline like the player shortcuts do. */
function key(e: KeyboardEvent) {
  const steps: Record<string, number> = {
    ArrowLeft: -5,
    ArrowDown: -5,
    ArrowRight: 5,
    ArrowUp: 5,
    PageDown: -60,
    PageUp: 60,
  }
  if (e.key in steps) {
    player.seek(player.now() + steps[e.key])
  }
  else if (e.key === 'Home' || e.key === 'End') {
    player.seek(e.key === 'Home'
      ? player.range.start
      : player.range.end)
  }
  else {
    return
  }
  e.preventDefault()
  e.stopPropagation()
}
</script>

<template>
  <div
    ref="area"
    role="slider"
    tabindex="0"
    aria-label="Timeline"
    :aria-valuemin="Math.floor(player.range.start)"
    :aria-valuemax="Math.ceil(player.range.end)"
    :aria-valuenow="Math.round(player.playhead)"
    :aria-valuetext="formatTime(player.playhead)"
    class="group focus-visible:ring-ring/50 relative cursor-pointer touch-none rounded-sm py-2 outline-none focus-visible:ring-3"
    :class="!player.anchor && 'pointer-events-none opacity-50'"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="up"
    @pointerleave="hoverX = null"
    @keydown="key"
  >
    <div class="mt-1.5 flex flex-col-reverse gap-0.5 transition-[gap] group-hover:gap-1">
      <div v-for="lane in lanes" :key="lane.id" :class="cn('relative h-1 transition-[height] not-group-hover:text-primary! group-hover:h-1.5', lane.color)">
        <div
          :class="cn('absolute inset-y-0 rounded-full bg-current opacity-40 transition-colors')"
          :style="{ left: `${lane.start * 100}%`, width: `${lane.width * 100}%` }"
        />
        <div
          :class="cn('absolute inset-y-0 rounded-full bg-current transition-colors')"
          :style="{ left: `${lane.start * 100}%`, width: `${lane.scrubWidth * 100}%` }"
        />
        <div
          v-if="hover && hover.videos.some(v => v.id === lane.id)"
          class="absolute inset-y-0 w-px bg-white/70"
          :style="{ left: `${hover.x}px` }"
        />
        <div
          class="absolute top-1/2 size-2.5 -translate-1/2 rounded-full shadow bg-current transition"
          :class="cn(
            scrub === null && 'scale-0 group-hover:scale-100',
            (position < lane.start || position > lane.start + lane.width) && 'scale-0!',
          )"
          :style="{ left: `${clamp(position, lane.start, lane.start + lane.width) * 100}%` }"
        />
      </div>
    </div>

    <div
      v-if="hover"
      ref="tooltip"
      class="bg-popover/95 text-popover-foreground pointer-events-none absolute bottom-full mb-2 w-max max-w-72 -translate-x-1/2 rounded-md border px-2.5 py-1.5 text-xs shadow-md backdrop-blur"
      :style="{ left: `${clamp(hover.x, tooltipSize.width.value / 2, hover.width - tooltipSize.width.value / 2)}px` }"
    >
      <div class="font-mono text-sm font-medium tabular-nums">
        {{ formatTime(hover.time) }}
      </div>
      <div v-for="v in hover.videos" :key="v.id" class="mt-1 flex items-center gap-2">
        <span :class="cn('size-2 shrink-0 rounded-full bg-current', v.color)" />
        <span class="text-muted-foreground min-w-0 flex-1 truncate">{{ v.title }}</span>
        <span class="font-mono tabular-nums">{{ formatTime(v.local) }}</span>
      </div>
    </div>
  </div>
</template>
