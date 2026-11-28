<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { Pause, Play } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import Tip from '@/ui/Tip.vue'

/**
 * Plays or pauses a synced video. One awaiting its offset is played as if clicked: starting it at the right moment
 * sets the offset. A synced one is paused apart from the others, and joins the timeline again once played.
 */
const props = withDefaults(defineProps<{
  participant: ParticipantView
  /** Smaller in one-row cards. */
  size?: 'icon-sm' | 'icon-xs'
}>(), { size: 'icon-sm' })
const emit = defineEmits<{
  /** Play or pause a video awaiting its offset. */
  toggle: []
  /** Pause a synced video apart from the others, or resume it. */
  pause: [paused: boolean]
}>()

const p = computed(() => props.participant)
const shown = computed(() => p.value.role === 'follower' && p.value.status !== 'disconnected')
const synced = computed(() => p.value.offset !== null)
const playing = computed(() => (synced.value
  ? p.value.status !== 'paused'
  : p.value.playing))
const label = computed(() => (playing.value
  ? 'Pause'
  : 'Play'))
const hint = computed(() => {
  if (!synced.value)
    return label.value
  return playing.value
    ? 'Pause sync'
    : 'Play in sync'
})

function click() {
  if (synced.value)
    emit('pause', playing.value)
  else emit('toggle')
}
</script>

<template>
  <Tip v-if="shown" :text="hint">
    <Button :size="size" variant="ghost" :aria-label="label" @click="click">
      <Pause v-if="playing" class="size-4" />
      <Play v-else class="size-4" />
    </Button>
  </Tip>
</template>
