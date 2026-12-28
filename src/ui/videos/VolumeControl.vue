<script setup lang="ts">
import { Volume1, Volume2, VolumeX } from '@lucide/vue'
import { refDebounced, useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import Tip from '@/ui/Tip.vue'

/** Sound of a video in its tab: a mute toggle and a volume slider. */
const props = defineProps<{
  /** 0..1 */
  volume: number
  muted: boolean
}>()
const emit = defineEmits<{ set: [sound: { volume?: number, muted?: boolean }] }>()

/** Volume set by unmuting a video at level 0. */
const UNMUTE_LEVEL = 0.5
/** Arrow keys step, percent. The pointer moves by 1 %. */
const KEY_STEP = 5
/** Time after a change that the tab has to confirm it, before the slider shows the reported level again, ms. */
const CONFIRM_MS = 1500

// The level is shown above the thumb while the slider is hovered, dragged or moved by keys.
const root = ref<HTMLElement>()
const thumb = shallowRef<HTMLElement>()
const hovered = ref(false)
const triggered = refDebounced(hovered, () => hovered.value ? 700 : 300)
const dragging = ref(false)
const keyed = ref(false)
const open = computed(() => (hovered.value && triggered.value) || dragging.value || keyed.value)

const reported = computed(() => (props.muted
  ? 0
  : Math.round(props.volume * 100)))
/** Level set here and not confirmed by the tab yet, so that the slider does not jump back while it is on its way. */
const draft = ref<number | null>(null)
const level = computed(() => draft.value ?? reported.value)
const silent = computed(() => level.value === 0)
const label = computed(() => (silent.value
  ? 'Unmute'
  : 'Mute'))

let confirmTimer: ReturnType<typeof setTimeout> | undefined
watch(reported, (value) => {
  if (!dragging.value && draft.value !== null && value === draft.value)
    draft.value = null
})

function settle() {
  clearTimeout(confirmTimer)
  confirmTimer = setTimeout(() => {
    if (!dragging.value)
      draft.value = null
  }, CONFIRM_MS)
}

// Changes are sent at most once per animation frame while dragging.
let pending: number | null = null
let frame = 0
function flush() {
  frame = 0
  if (pending === null)
    return
  const value = pending
  pending = null
  emit('set', value > 0
    ? { volume: value / 100, muted: false }
    : { volume: 0 })
}

function set(value: number) {
  value = Math.min(100, Math.max(0, Math.round(value)))
  if (value === level.value)
    return
  draft.value = value
  pending = value
  frame ||= requestAnimationFrame(flush)
  settle()
}

function toggleMute() {
  if (silent.value) {
    draft.value = props.volume > 0
      ? Math.round(props.volume * 100)
      : UNMUTE_LEVEL * 100
    emit('set', props.volume > 0
      ? { muted: false }
      : { volume: UNMUTE_LEVEL, muted: false })
  }
  else {
    draft.value = 0
    emit('set', { muted: true })
  }
  settle()
}

onMounted(() => {
  thumb.value = root.value?.querySelector<HTMLElement>('[data-slot="slider-thumb"]') ?? undefined
})
useEventListener(window, ['pointerup', 'pointercancel'], () => {
  if (!dragging.value)
    return
  dragging.value = false
  settle()
})
onBeforeUnmount(() => {
  clearTimeout(confirmTimer)
  if (frame)
    cancelAnimationFrame(frame)
  flush()
})

function onKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  keyed.value = true
}

/** Arrows step by 5 % instead of the slider's 1 %. */
function onKeydownCapture(event: KeyboardEvent) {
  const direction = {
    ArrowRight: 1,
    ArrowUp: 1,
    ArrowLeft: -1,
    ArrowDown: -1,
  }[event.key]
  if (direction === undefined)
    return
  event.preventDefault()
  event.stopPropagation()
  keyed.value = true
  set(level.value + direction * KEY_STEP)
}
</script>

<template>
  <div class="flex items-center gap-2.5 -my-1">
    <Tip :text="label">
      <Button size="icon-sm" variant="ghost" class="shrink-0 size-7" :aria-label="label" @click="toggleMute">
        <VolumeX v-if="silent" class="size-4" />
        <Volume1 v-else-if="level < 50" class="size-4" />
        <Volume2 v-else class="size-4" />
      </Button>
    </Tip>
    <!-- Keys stop here: the slider's own keys must not reach the player shortcuts. -->
    <Tooltip :open="open">
      <TooltipTrigger as-child :reference="thumb">
        <div
          ref="root"
          data-no-drag
          class="flex min-w-0 flex-1"
          @pointerenter="hovered = true"
          @pointerleave="hovered = false"
          @pointerdown="dragging = true"
          @keydown.capture="onKeydownCapture"
          @keydown="onKeydown"
          @focusout="keyed = false"
        >
          <Slider
            :model-value="[level]"
            :min="0"
            :max="100"
            :step="1"
            thumb-label="Volume"
            @update:model-value="v => v && set(v[0]!)"
          />
        </div>
      </TooltipTrigger>
      <!-- Without aria-label, the tooltip's accessible copy keeps the first level shown. -->
      <TooltipContent side="top" update-position-strategy="always" :aria-label="`${level}%`" class="font-mono tabular-nums">
        {{ level }}%
      </TooltipContent>
    </Tooltip>
  </div>
</template>
