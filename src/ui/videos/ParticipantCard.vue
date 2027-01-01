<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { computed } from 'vue'
import { formatTime } from '@/lib/time'
import OffsetControl from './OffsetControl.vue'
import StatusBadge from './StatusBadge.vue'
import VideoCard from './VideoCard.vue'
import VolumeControl from './VolumeControl.vue'

/** A video in Unison. Its actions come from the parent, see `./actions`. */
const props = defineProps<{
  participant: ParticipantView
  /** Offsets can be captured from the main video. */
  anchorConnected?: boolean
  /** The video lives in the window's active tab. */
  active: boolean
  /** Hovered here or in another Unison UI. */
  highlighted?: boolean
  /** One row without the time, the status and the offset controls, see VideoCard. */
  mini?: boolean
  /** See-through background, for cards shown over videos. */
  translucent?: boolean
  /** The Unison Player is open in the page of this video. */
  embedded?: boolean
}>()
const emit = defineEmits<{
  hover: [on: boolean]
  setOffset: [offset: number]
  clearOffset: []
  nudge: [delta: number]
  capture: []
  setVolume: [sound: { volume?: number, muted?: boolean }]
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
const shield = computed(() => (props.embedded
  ? 'embedded'
  : p.value.protected
    ? 'protected'
    : null))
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
    :shield="shield"
    :mini="mini"
    actions-align="top"
    @mouseenter="emit('hover', true)"
    @mouseleave="emit('hover', false)"
  >
    <template v-if="$slots.handle" #handle>
      <slot name="handle" />
    </template>

    <template #meta>
      <span class="font-mono tabular-nums">{{ formatTime(p.time) }} / {{ p.duration === -1 ? 'live' : formatTime(p.duration) }}</span>
      <StatusBadge :status="p.status" :offset="p.offset" :duration="p.duration" />
    </template>

    <template #actions>
      <slot name="actions" />
    </template>

    <OffsetControl
      v-if="!isAnchor && !mini"
      class="mt-2.5"
      :offset="p.offset"
      :can-capture="anchorConnected && p.status !== 'disconnected'"
      @set="emit('setOffset', $event)"
      @clear="emit('clearOffset')"
      @nudge="emit('nudge', $event)"
      @capture="emit('capture')"
    />
    <VolumeControl
      v-if="!mini && p.volume !== null"
      :class="!isAnchor ? 'mt-1.5' : 'mt-1'"
      :volume="p.volume"
      :muted="p.muted"
      @set="emit('setVolume', $event)"
    />
  </VideoCard>
</template>
