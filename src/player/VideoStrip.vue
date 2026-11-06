<script setup lang="ts">
import { Eye, EyeOff } from '@lucide/vue'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import ParticipantCard from '@/ui/ParticipantCard.vue'
import Tip from '@/ui/Tip.vue'
import { usePlayer } from './player'
import { useSortable } from './useSortable'

/** The videos in Unison, in slot order. Dragging a card moves its video to another slot. */
const player = usePlayer()
const list = ref<HTMLElement | null>(null)
const sortable = useSortable(list, {
  axis: 'x',
  onMove: (from, to) => player.moveCard(from, to),
  onDrag: index => index !== null && player.hover(null),
})

function visibilityHint(card: { hidden: boolean, slotted: boolean }) {
  if (!card.slotted)
    return { text: 'Show in the player', hint: 'The layout has no slot left for it: a new one is added' }
  return card.hidden
    ? { text: 'Show in the player', hint: undefined }
    : { text: 'Hide from the player', hint: 'It keeps playing in its tab' }
}
</script>

<template>
  <div ref="list" class="flex w-fit max-w-full gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
    <div
      v-for="(card, i) in player.cards"
      :key="card.participant.id"
      data-sortable
      class="w-72 shrink-0 cursor-grab touch-none transition-opacity active:cursor-grabbing"
      :class="(card.hidden || !card.slotted) && 'opacity-50 hover:opacity-80'"
      :style="sortable.itemStyle(i)"
      @pointerdown="sortable.onPointerDown($event, i)"
    >
      <ParticipantCard
        compact
        translucent
        :confirm-remove="false"
        :participant="card.participant"
        :anchor-connected="player.anchor?.status !== 'disconnected'"
        :followers="player.followers.length"
        :active="false"
        :highlighted="player.highlighted === card.participant.id"
        @hover="player.hover($event ? card.participant.id : null)"
        @remove="player.remove(card.participant.id)"
        @focus="player.send({ type: 'focus', participantId: card.participant.id })"
        @reopen="player.send({ type: 'reopen', participantId: card.participant.id })"
      >
        <template #actions>
          <Tip v-bind="visibilityHint(card)">
            <Button size="icon-sm" variant="ghost" :aria-label="visibilityHint(card).text" @click="player.toggleHidden(card.participant.id)">
              <EyeOff v-if="card.hidden || !card.slotted" />
              <Eye v-else />
            </Button>
          </Tip>
        </template>
      </ParticipantCard>
    </div>
  </div>
</template>
