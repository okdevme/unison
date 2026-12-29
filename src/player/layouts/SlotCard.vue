<script setup lang="ts">
import type { CSSProperties } from 'vue'
import type { SlotRow } from '@/player/store/arrangement'
import { GripVertical, Plus } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { MAX_SLOTS } from '@/core/layout/slots'
import { cn } from '@/lib/utils'
import { useEmbed } from '@/player/embed'
import { usePlayer } from '@/player/store/player'
import Tip from '@/ui/Tip.vue'
import ParticipantCard from '@/ui/videos/ParticipantCard.vue'

/**
 * A slot with its video, or a video without a slot. The number turns into the handle that moves the slot, the video
 * has a handle of its own to move it to another slot.
 */
const props = defineProps<{
  row: SlotRow
  canCreate: boolean
  number: number
  highlighted: boolean
  /** A dragged video would land here. */
  targeted: boolean
  /** The video is being dragged, with this style. */
  videoDrag: CSSProperties | null
  /** The slot is being dragged. */
  slotDragged: boolean
  /** Inactive videos are dimmed as well, as the player's canvas fades them. */
  dimInactive?: boolean
}>()
const emit = defineEmits<{
  grabSlot: [e: PointerEvent]
  grabVideo: [e: PointerEvent]
  create: []
  hover: [on: boolean]
}>()
const embed = useEmbed()
const player = usePlayer()
/** Dimmed like its picture on the canvas: hidden, inactive in the player, or without a slot. */
const dimmed = computed(() => props.row.hidden || !props.row.slot
  || (props.dimInactive && !!props.row.participant && player.inactive(props.row.participant.id)))
</script>

<template>
  <div
    :data-video-target="row.index"
    :class="cn(
      'group @container flex items-center rounded-lg border select-none hover:border-primary has-[.video-grip:hover]:border-border!',
      row.slot ? 'bg-card/40' : 'border-dashed',
      (targeted || highlighted) && 'border-primary',
      slotDragged && 'bg-popover shadow-md border-primary cursor-grabbing *:pointer-events-none',
    )"
    @mouseenter="emit('hover', true)"
    @mouseleave="emit('hover', false)"
  >
    <div class="p-1.5 pr-0">
      <div
        v-if="row.slot"
        class="bg-muted flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-xs font-medium tabular-nums active:cursor-grabbing"
        aria-label="Drag to reorder the slots"
        @pointerdown="emit('grabSlot', $event)"
      >
        <GripVertical class="size-4" :class="!slotDragged && 'hidden group-hover:block'" />
        <span v-if="!slotDragged" class="group-hover:hidden">{{ number }}</span>
      </div>
      <Tip v-else :text="canCreate ? 'Add slot' : `Maximum ${MAX_SLOTS} slots`">
        <span class="inline-flex">
          <Button size="icon-xs" variant="outline" class="size-6" :disabled="!canCreate" aria-label="Add slot" @click="emit('create')">
            <Plus />
          </Button>
        </span>
      </Tip>
    </div>
    <div
      v-if="row.participant"
      :class="cn(
        'min-w-0 flex-1 rounded-md p-1.5 transition-opacity ring-primary has-[.video-grip:hover]:ring-1',
        dimmed && 'opacity-50 hover:opacity-80',
        videoDrag && 'bg-popover opacity-100 shadow-md ring-1',
      )"
      :style="videoDrag ?? undefined"
    >
      <ParticipantCard
        mini
        :participant="row.participant"
        :active="false"
        :embedded="embed?.participantId === row.participant.id"
      >
        <template #handle>
          <div
            class="video-grip text-muted-foreground hover:text-foreground flex cursor-grab touch-none items-center self-stretch active:cursor-grabbing"
            aria-label="Drag to another slot"
            @pointerdown="emit('grabVideo', $event)"
          >
            <GripVertical class="size-4" />
          </div>
        </template>
        <template v-if="row.slot && $slots['video-actions']" #actions>
          <slot name="video-actions" />
        </template>
      </ParticipantCard>
    </div>
    <div v-else class="text-muted-foreground flex h-6 min-w-0 flex-1 items-center pl-2.5 text-sm">
      Empty
    </div>
    <!-- Narrow cards show their actions only while hovered. -->
    <div v-if="row.slot && $slots['slot-actions']" class="flex shrink-0 pr-1.5 @max-[9rem]:hidden @max-[9rem]:group-hover:flex">
      <slot name="slot-actions" />
    </div>
  </div>
</template>
