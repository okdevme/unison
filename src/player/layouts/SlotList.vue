<script setup lang="ts">
import type { SlotRow } from '@/player/store/arrangement'
import { computed, onBeforeUnmount, ref } from 'vue'
import { cn } from '@/lib/utils'
import { useDropDrag } from '@/player/composables/useDropDrag'
import { useSortable } from '@/player/composables/useSortable'
import { usePlayer } from '@/player/store/player'
import SlotCard from './SlotCard.vue'

/**
 * The slots of the shown layout and the videos without one. A slot is moved by its number between the others, which
 * changes its stacking; a video is moved by its own handle onto another slot, swapping the two.
 */
const props = defineProps<{
  horizontal?: boolean
  /** Dim inactive videos too, as the player's canvas fades them. */
  dimInactive?: boolean
}>()
defineSlots<{
  'video-actions': (props: { row: SlotRow }) => any
  'slot-actions': (props: { row: SlotRow }) => any
}>()

const player = usePlayer()
const videos = useDropDrag('video-target', (from, to) => player.swapVideos(Number(from), Number(to)))
// The slots come first, so that sortable item i is the slot of row i.
const list = ref<HTMLElement | null>(null)
const slotIds = computed(() => player.rows.flatMap(r => (r.slot
  ? [r.slot.id]
  : [])))
const slots = useSortable(list, {
  axis: props.horizontal
    ? 'x'
    : 'y',
  onMove: (from, to) => player.reorderSlots(slotIds.value[from], slotIds.value[to]),
  onDrag: index => index !== null && player.hover(null),
})
const dragging = computed(() => videos.drag.value !== null || slots.drag.value !== null)

function grabVideo(e: PointerEvent, row: SlotRow) {
  player.hover(null)
  videos.onPointerDown(e, String(row.index))
}

function hover(row: SlotRow, on: boolean) {
  if (!dragging.value) {
    player.hover(on
      ? row.participant?.id ?? null
      : null)
    player.hoveredSlot = on
      ? row.slot?.id ?? null
      : null
  }
}

onBeforeUnmount(() => (player.hoveredSlot = null))
</script>

<template>
  <!-- Side by side, the cards shrink to fit like browser tabs. -->
  <div ref="list" :class="cn(horizontal ? 'flex gap-2' : 'flex flex-col gap-1.5')">
    <SlotCard
      v-for="(row, i) in player.rows"
      :key="row.participant?.id ?? row.slot!.id"
      :class="horizontal && 'w-64 min-w-24'"
      :data-sortable="row.slot ? '' : undefined"
      :style="row.slot ? slots.itemStyle(i) : undefined"
      :row="row"
      :can-create="!!row.participant && player.canShowVideo(row.participant.id)"
      :number="i + 1"
      :highlighted="!dragging && !!row.participant && player.highlighted === row.participant.id"
      :targeted="videos.drag.value?.over === String(row.index)"
      :video-drag="videos.drag.value?.from === String(row.index) ? videos.itemStyle(String(row.index)) : null"
      :slot-dragged="!!row.slot && slots.drag.value?.from === i"
      :dim-inactive="dimInactive"
      @grab-slot="slots.onPointerDown($event, i)"
      @grab-video="grabVideo($event, row)"
      @create="player.showVideo(row.participant!.id)"
      @hover="hover(row, $event)"
    >
      <template v-if="$slots['video-actions']" #video-actions>
        <slot name="video-actions" :row="row" />
      </template>
      <template v-if="$slots['slot-actions']" #slot-actions>
        <slot name="slot-actions" :row="row" />
      </template>
    </SlotCard>
  </div>
</template>
