<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { ArrowUpRight, Pause, Play, RotateCcw, Trash2 } from '@lucide/vue'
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
import VideoCard from './VideoCard.vue'

const props = withDefaults(defineProps<{
  participant: ParticipantView
  anchorConnected: boolean
  followers: number
  /** The video lives in the window's active tab. */
  active: boolean
  /** Hovered here or in another Unison UI. */
  highlighted?: boolean
  /** One row with the given actions and Remove only, see VideoCard. */
  mini?: boolean
  /** See-through background, for cards shown over videos. */
  translucent?: boolean
  /** Ask before removing the main video with others; off when the parent asks itself. */
  confirmRemove?: boolean
}>(), { confirmRemove: true })
const emit = defineEmits<{
  remove: []
  focus: []
  reopen: []
  toggle: []
  hover: [on: boolean]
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
/** A video awaiting its offset plays on its own: starting it at the right moment sets the offset. */
const button = computed(() => (props.mini
  ? 'icon-xs'
  : 'icon-sm'))
const canToggle = computed(() => !props.mini && p.value.offset === null && p.value.status !== 'disconnected')
</script>

<template>
  <VideoCard
    :name="name"
    :fav-icon-url="p.favIconUrl"
    :host="host"
    :active="active"
    :highlighted="highlighted"
    :translucent="translucent"
    :main="isAnchor"
    :mini="mini"
    actions-align="top"
    @mouseenter="emit('hover', true)"
    @mouseleave="emit('hover', false)"
  >
    <template v-if="$slots.handle" #handle>
      <slot name="handle" />
    </template>

    <template #meta>
      <span class="font-mono tabular-nums">{{ formatTime(p.time) }} / {{ formatTime(p.duration) }}</span>
      <StatusBadge :status="p.status" />
    </template>

    <template #actions>
      <slot name="actions" />
      <Tip
        v-if="canToggle"
        :text="p.playing ? 'Pause' : 'Play'"
      >
        <Button size="icon-sm" variant="ghost" :aria-label="p.playing ? 'Pause' : 'Play'" @click="emit('toggle')">
          <Pause v-if="p.playing" class="size-4" />
          <Play v-else class="size-4" />
        </Button>
      </Tip>
      <template v-if="!mini">
        <Tip v-if="p.status === 'disconnected' && p.tabId === null" text="Open in a new tab">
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
      <AlertDialog v-if="isAnchor && followers > 0 && confirmRemove">
        <Tip text="Remove and stop syncing">
          <AlertDialogTrigger as-child>
            <Button :size="button" variant="ghost" aria-label="Remove and stop syncing">
              <Trash2 class="size-4" />
            </Button>
          </AlertDialogTrigger>
        </Tip>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the main video?</AlertDialogTitle>
            <AlertDialogDescription>
              All synced videos are removed from Unison as well.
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
      <Tip v-else :text="isAnchor && followers > 0 ? 'Remove and stop syncing' : 'Remove from Unison'">
        <Button :size="button" variant="ghost" :aria-label="isAnchor && followers > 0 ? 'Remove and stop syncing' : 'Remove from Unison'" @click="emit('remove')">
          <Trash2 class="size-4" />
        </Button>
      </Tip>
    </template>

    <OffsetControl
      v-if="!isAnchor && !mini"
      class="mt-3"
      :offset="p.offset"
      :can-capture="anchorConnected && p.status !== 'disconnected'"
      @set="emit('setOffset', $event)"
      @clear="emit('clearOffset')"
      @nudge="emit('nudge', $event)"
      @capture="emit('capture')"
    />
  </VideoCard>
</template>
