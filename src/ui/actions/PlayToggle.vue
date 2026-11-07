<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { Pause, Play } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import Tip from '@/ui/Tip.vue'

/** Plays or pauses a video awaiting its offset: starting it at the right moment sets the offset. */
const props = defineProps<{
  participant: ParticipantView
}>()
const emit = defineEmits<{ toggle: [] }>()

const shown = computed(() => props.participant.offset === null && props.participant.status !== 'disconnected')
const label = computed(() => (props.participant.playing
  ? 'Pause'
  : 'Play'))
</script>

<template>
  <Tip v-if="shown" :text="label">
    <Button size="icon-sm" variant="ghost" :aria-label="label" @click="emit('toggle')">
      <Pause v-if="participant.playing" class="size-4" />
      <Play v-else class="size-4" />
    </Button>
  </Tip>
</template>
