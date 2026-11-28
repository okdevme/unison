<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { ArrowUpRight, RotateCcw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import Tip from '@/ui/Tip.vue'

/** Goes to the tab of a video, or opens the video again once its tab is gone. */
defineProps<{
  participant: ParticipantView
}>()
const emit = defineEmits<{ focus: [], reopen: [] }>()
</script>

<template>
  <Tip v-if="participant.status === 'disconnected' && participant.tabId === null" text="Open in a new tab">
    <Button size="icon-sm" variant="ghost" aria-label="Open in a new tab" @click="emit('reopen')">
      <RotateCcw class="size-4" />
    </Button>
  </Tip>
  <Tip v-else text="Go to tab">
    <Button size="icon-sm" variant="ghost" aria-label="Go to tab" @click="emit('focus')">
      <ArrowUpRight class="size-4" />
    </Button>
  </Tip>
</template>
