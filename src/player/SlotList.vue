<script setup lang="ts">
import type { SlotRow } from './player'
import { Eye, EyeOff, GripVertical, Plus } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import ParticipantCard from '@/ui/ParticipantCard.vue'
import Tip from '@/ui/Tip.vue'
import { usePlayer } from './player'
import { useSwap } from './useSwap'

/** The slots of the shown layout and the videos without one. Dragging a video onto another slot swaps them. */
const player = usePlayer()
const swap = useSwap((from, to) => player.swapVideos(from, to))
const dragging = computed(() => swap.drag.value !== null)

function grab(e: PointerEvent, row: SlotRow) {
  player.hover(null)
  swap.onPointerDown(e, row.index)
}
</script>

<template>
  <div class="space-y-1.5">
    <div
      v-for="(row, i) in player.rows"
      :key="row.participant?.id ?? row.slot!.id"
      :data-swap-target="row.index"
      :class="cn(
        'flex items-center rounded-lg border transition-colors',
        row.slot ? 'bg-card/40' : 'border-dashed',
        (swap.drag.value?.over === row.index || (!dragging && row.participant && player.highlighted === row.participant.id)) && 'border-primary',
      )"
      @mouseenter="!dragging && player.hover(row.participant?.id ?? null)"
      @mouseleave="!dragging && player.hover(null)"
    >
      <div class="p-1.5 pr-0">
        <span
          v-if="row.slot"
          class="bg-muted flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-medium tabular-nums"
        >{{ i + 1 }}</span>
        <Tip v-else text="Create slot">
          <Button size="icon-xs" variant="outline" class="size-6" aria-label="Create slot" @click="player.showVideo(row.participant!.id)">
            <Plus />
          </Button>
        </Tip>
      </div>
      <div
        v-if="row.participant"
        :class="cn(
          'min-w-0 flex-1 rounded-md transition-opacity p-1.5',
          (row.hidden || !row.slot) && 'opacity-50 hover:opacity-80',
          swap.drag.value?.from === row.index && 'bg-popover opacity-100 shadow-md ring-1 ring-border',
        )"
        :style="swap.itemStyle(row.index)"
      >
        <ParticipantCard
          mini
          :confirm-remove="false"
          :participant="row.participant"
          :anchor-connected="player.anchor?.status !== 'disconnected'"
          :followers="player.followers.length"
          :active="false"
          @remove="player.remove(row.participant.id)"
        >
          <template #handle>
            <div
              class="text-muted-foreground hover:text-foreground flex cursor-grab touch-none items-center self-stretch active:cursor-grabbing"
              aria-label="Drag to another slot"
              @pointerdown="grab($event, row)"
            >
              <GripVertical class="size-4" />
            </div>
          </template>
          <template v-if="row.slot" #actions>
            <Tip :text="row.hidden ? 'Show' : 'Hide'">
              <Button size="icon-xs" variant="ghost" :aria-label="row.hidden ? 'Show' : 'Hide'" @click="player.toggleHidden(row.participant.id)">
                <EyeOff v-if="row.hidden" class="size-4" />
                <Eye v-else class="size-4" />
              </Button>
            </Tip>
          </template>
        </ParticipantCard>
      </div>
      <div v-else class="text-muted-foreground flex h-6 min-w-0 flex-1 items-center text-sm pl-2.5">
        Empty
      </div>
    </div>
  </div>
</template>
