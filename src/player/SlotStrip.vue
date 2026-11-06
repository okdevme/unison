<script setup lang="ts">
import { Film, Plus, X } from '@lucide/vue'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import Tip from '@/ui/Tip.vue'
import { usePlayer } from './player'
import { useSortable } from './useSortable'

/** Slots of the layout from the bottom-most to the top-most. Dragging changes their numbers and stacking. */
const player = usePlayer()
const list = ref<HTMLElement | null>(null)
const sortable = useSortable(list, {
  axis: 'x',
  onMove: (from, to) => player.reorderSlots(from, to),
})
</script>

<template>
  <div class="flex items-center gap-2">
    <div ref="list" class="flex min-w-0 gap-2 overflow-x-auto scrollbar-none">
      <div
        v-for="(view, i) in player.slots"
        :key="view.slot.id"
        data-sortable
        class="bg-card/60 hover:border-primary flex h-9 w-52 shrink-0 cursor-grab touch-none items-center gap-2 rounded-lg border pr-1 pl-1.5 text-sm transition-colors active:cursor-grabbing"
        :class="view.participant && player.highlighted === view.participant.id && 'border-primary'"
        :style="sortable.itemStyle(i)"
        @pointerdown="sortable.onPointerDown($event, i)"
        @mouseenter="player.hover(view.participant?.id ?? null)"
        @mouseleave="player.hover(null)"
      >
        <span class="bg-muted flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-medium tabular-nums">{{ i + 1 }}</span>
        <template v-if="view.participant">
          <img v-if="view.participant.favIconUrl" :src="view.participant.favIconUrl" alt="" class="size-4 shrink-0" draggable="false">
          <Film v-else class="text-muted-foreground size-4 shrink-0" />
          <Tip :text="view.participant.title || 'Video'" truncated>
            <span class="min-w-0 flex-1 truncate" :class="view.hidden && 'text-muted-foreground'">{{ view.participant.title || 'Video' }}</span>
          </Tip>
        </template>
        <span v-else class="text-muted-foreground min-w-0 flex-1 truncate">Empty</span>
        <Tip text="Remove">
          <Button size="icon-xs" variant="ghost" aria-label="Remove slot" @click="player.removeSlot(view.slot.id)">
            <X />
          </Button>
        </Tip>
      </div>
    </div>
    <Tip text="Add a slot">
      <Button size="icon-sm" variant="outline" class="shrink-0 bg-card/60! border-border! hover:border-primary! size-9!" aria-label="Add slot" @click="player.addSlot()">
        <Plus class="size-3.5 text-foreground" />
      </Button>
    </Tip>
  </div>
</template>
