<script setup lang="ts">
import type { Rect } from '@/core/layout/geometry'
import type { SlotView } from '@/player/store/arrangement'
import { Eye, EyeOff, Maximize2 } from '@lucide/vue'
import { useElementSize } from '@vueuse/core'
import { computed, onBeforeUnmount, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { isFull } from '@/core/layout/geometry'
import { usePlayer } from '@/player/store/player'
import PlayToggle from '@/ui/actions/PlayToggle.vue'
import Tip from '@/ui/Tip.vue'
import ParticipantCard from '@/ui/videos/ParticipantCard.vue'

/** The card of a hovered video with what can be done to it, kept clear of the player controls. */
const props = defineProps<{
  view: SlotView
  /** The slot, in canvas px. */
  rect: Rect
  canvas: Rect
  /** Top of the player controls, px from the canvas top. */
  bottom: number
}>()
/** The pointer is over the card. A card removed under the pointer gets no pointerleave, so it reports leaving then. */
const emit = defineEmits<{ over: [on: boolean] }>()
onBeforeUnmount(() => emit('over', false))

const WIDTH = 360
const MARGIN = 8
const player = usePlayer()
const panel = ref<HTMLElement>()
const { height } = useElementSize(panel)
const p = computed(() => props.view.participant!)
const full = computed(() => isFull(props.view.slot.rect))

function clamp(v: number, min: number, max: number) {
  return Math.min(Math.max(min, max), Math.max(min, v))
}

const style = computed(() => {
  const width = Math.min(WIDTH, props.canvas.w - 2 * MARGIN)
  const bottom = Math.min(props.canvas.h, props.bottom) - MARGIN - height.value
  return {
    left: `${clamp(props.rect.x + props.rect.w - width - MARGIN, MARGIN, props.canvas.w - width - MARGIN)}px`,
    top: `${clamp(props.rect.y + MARGIN, MARGIN, bottom)}px`,
    width: `${width}px`,
  }
})
</script>

<template>
  <div
    ref="panel"
    class="pointer-events-auto absolute"
    :style="style"
    @pointerenter="emit('over', true)"
    @pointerleave="emit('over', false)"
  >
    <ParticipantCard
      translucent
      :participant="p"
      :anchor-connected="player.anchor?.status !== 'disconnected'"
      :active="false"
      :embedded="player.embed?.participantId === p.id"
      @set-offset="player.send({ type: 'set-offset', participantId: p.id, offset: $event })"
      @clear-offset="player.send({ type: 'clear-offset', participantId: p.id })"
      @nudge="player.send({ type: 'nudge', participantId: p.id, delta: $event })"
      @capture="player.send({ type: 'capture-offset', participantId: p.id })"
      @set-volume="player.send({ type: 'set-volume', participantId: p.id, ...$event })"
    >
      <template #actions>
        <PlayToggle
          :participant="p"
          @toggle="player.send({ type: 'toggle', participantId: p.id })"
          @pause="player.send({ type: 'set-paused', participantId: p.id, paused: $event })"
        />
        <Tip :text="view.hidden ? 'Unhide' : 'Hide'">
          <Button size="icon-sm" variant="ghost" :aria-label="view.hidden ? 'Unhide' : 'Hide'" @click="player.toggleHidden(p.id)">
            <EyeOff v-if="view.hidden" />
            <Eye v-else />
          </Button>
        </Tip>
        <Tip v-if="!full" :text="full ? 'Fills the player' : 'Expand'">
          <span class="inline-flex">
            <Button size="icon-sm" variant="ghost" :disabled="full" aria-label="Expand" @click="player.expand(view.slot.id)">
              <Maximize2 />
            </Button>
          </span>
        </Tip>
      </template>
    </ParticipantCard>
  </div>
</template>
