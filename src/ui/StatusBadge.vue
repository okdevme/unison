<script setup lang="ts">
import type { ParticipantStatus } from '@/core/types'
import { Loader2 } from '@lucide/vue'
import { computed } from 'vue'
import { cn } from '@/lib/utils'
import Tip from './Tip.vue'

const props = defineProps<{ status: ParticipantStatus }>()

const meta: Record<ParticipantStatus, { label: string, tone: string, spin?: boolean, hint: string }> = {
  'synced': { label: 'Synced', tone: 'bg-success/15 text-success', hint: 'Playing in sync' },
  'awaiting-offset': {
    label: 'Awaiting offset',
    tone: 'bg-primary/15 text-primary',
    hint: 'Set an offset to start syncing this video',
  },
  'disconnected': {
    label: 'Reconnecting',
    tone: 'bg-warning/15 text-warning',
    spin: true,
    hint: 'Waiting for the video to become available again',
  },
  'buffering': {
    label: 'Buffering',
    tone: 'bg-warning/15 text-warning',
    spin: true,
    hint: 'Waiting for data',
  },
  'interrupted': {
    label: 'Interrupted',
    tone: 'bg-warning/15 text-warning',
    hint: 'Other content (e.g. an ad) is playing; the rest waits',
  },
  'blocked': {
    label: 'Needs a click',
    tone: 'bg-destructive/15 text-destructive',
    hint: 'The browser blocked autoplay. Open the tab and click the video once.',
  },
  'out-of-range': {
    label: 'Outside range',
    tone: 'bg-muted text-muted-foreground',
    hint: 'The current position is before the start of this video',
  },
  'paused': {
    label: 'Paused',
    tone: 'bg-muted text-muted-foreground',
    hint: 'Paused apart from the others. Play it to sync it again.',
  },
  'finished': {
    label: 'Finished',
    tone: 'bg-muted text-muted-foreground',
    hint: 'This video has played to its end',
  },
}

const m = computed(() => meta[props.status])
</script>

<template>
  <Tip :text="m.hint">
    <span
      :class="cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap', m.tone)"
    >
      <Loader2 v-if="m.spin" class="size-3 animate-spin" />
      {{ m.label }}
    </span>
  </Tip>
</template>
