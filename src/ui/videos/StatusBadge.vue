<script setup lang="ts">
import type { MaybeRefOrGetter } from 'vue'
import type { ParticipantStatus } from '@/core/types'
import { Loader2 } from '@lucide/vue'
import { computed, toValue } from 'vue'
import { formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import Tip from '@/ui/Tip.vue'

const props = defineProps<{
  status: ParticipantStatus
  offset?: number | null
  duration?: number | null
}>()

const meta: Record<ParticipantStatus, { label: string, tone: string, spin?: boolean, hint: MaybeRefOrGetter<string> }> = {
  'synced': { label: 'Synced', tone: 'bg-success/15 text-success', hint: 'Playing in sync' },
  'awaiting-offset': {
    label: 'Awaiting input',
    tone: 'bg-primary/15 text-primary',
    hint: 'Play or set a start time to begin syncing',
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
    hint: 'Other content (ad) has interrupted the video',
  },
  'blocked': {
    label: 'Needs a click',
    tone: 'bg-destructive/15 text-destructive',
    hint: 'The browser blocked autoplay',
  },
  'out-of-range': {
    label: 'Coming up',
    tone: 'bg-muted text-muted-foreground',
    hint: () => props.offset != null
      ? `Starts at ${formatTime(props.offset)}`
      : 'Starts later',
  },
  'paused': {
    label: 'Paused',
    tone: 'bg-muted text-muted-foreground',
    hint: 'You paused the sync',
  },
  'finished': {
    label: 'Finished',
    tone: 'bg-muted text-muted-foreground',
    hint: () => props.offset != null && props.duration != null
      ? `Ended at ${formatTime(props.offset + props.duration)}`
      : 'Ended earlier',
  },
}

const m = computed(() => meta[props.status])
</script>

<template>
  <Tip :text="toValue(m.hint)">
    <span
      :class="cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap', m.tone)"
    >
      <Loader2 v-if="m.spin" class="size-3 animate-spin" />
      {{ m.label }}
    </span>
  </Tip>
</template>
