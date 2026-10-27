<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { ArrowUpRight, Film, RotateCcw, Trash2 } from '@lucide/vue'
import { computed } from 'vue'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatTime } from '@/lib/time'
import OffsetControl from './OffsetControl.vue'
import StatusBadge from './StatusBadge.vue'
import Tip from './Tip.vue'

const props = defineProps<{
  participant: ParticipantView
  anchorConnected: boolean
  followers: number
  /** The video lives in the window's active tab. */
  active: boolean
}>()
const emit = defineEmits<{
  remove: []
  focus: []
  reopen: []
  setOffset: [offset: number]
  clearOffset: []
  nudge: [delta: number]
  capture: []
}>()

const p = computed(() => props.participant)
const isAnchor = computed(() => p.value.role === 'anchor')
const host = computed(() => {
  try {
    return new URL(p.value.url).hostname.replace(/^www\./, '')
  }
  catch {
    return ''
  }
})
const name = computed(() => p.value.title || host.value || 'Video')
</script>

<template>
  <div class="bg-card rounded-lg border p-3 shadow-xs" :class="active && 'border-primary/40'">
    <div class="flex items-start gap-2.5">
      <div class="bg-muted mt-0.5 flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md">
        <img v-if="p.favIconUrl" :src="p.favIconUrl" alt="" class="size-4">
        <Film v-else class="text-muted-foreground size-4" />
      </div>
      <div class="min-w-0 flex-1">
        <Tip :text="name" truncated>
          <div class="truncate text-sm leading-tight font-medium">
            {{ name }}
          </div>
        </Tip>
        <div class="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span>{{ host }}</span>
          <span class="font-mono tabular-nums">{{ formatTime(p.time) }} / {{ formatTime(p.duration) }}</span>
          <StatusBadge :status="p.status" />
        </div>
      </div>
      <div class="-mt-1 -mr-1 flex shrink-0">
        <Tip v-if="p.status === 'disconnected' && p.tabId === null" text="Open the video in a new tab">
          <Button size="icon-sm" variant="ghost" @click="emit('reopen')">
            <RotateCcw />
          </Button>
        </Tip>
        <Tip v-else text="Go to tab">
          <Button size="icon-sm" variant="ghost" @click="emit('focus')">
            <ArrowUpRight />
          </Button>
        </Tip>
        <AlertDialog v-if="isAnchor && followers > 0">
          <Tip text="Remove and stop syncing">
            <AlertDialogTrigger as-child>
              <Button size="icon-sm" variant="ghost">
                <Trash2 />
              </Button>
            </AlertDialogTrigger>
          </Tip>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove the main video?</AlertDialogTitle>
              <AlertDialogDescription>
                All synced videos are removed from Unison as well. The videos themselves are not affected.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction @click="emit('remove')">
                Remove all
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Tip v-else text="Remove from Unison">
          <Button size="icon-sm" variant="ghost" @click="emit('remove')">
            <Trash2 />
          </Button>
        </Tip>
      </div>
    </div>

    <OffsetControl
      v-if="!isAnchor"
      class="mt-3"
      :offset="p.offset"
      :can-capture="anchorConnected && p.status !== 'disconnected'"
      @set="emit('setOffset', $event)"
      @clear="emit('clearOffset')"
      @nudge="emit('nudge', $event)"
      @capture="emit('capture')"
    />
  </div>
</template>
