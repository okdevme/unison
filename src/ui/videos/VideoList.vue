<script setup lang="ts">
import type { ParticipantView, UiMessage, ViewState } from '@/core/protocol'
import { computed } from 'vue'
import PlayToggle from '@/ui/actions/PlayToggle.vue'
import RemoveButton from '@/ui/actions/RemoveButton.vue'
import TabButton from '@/ui/actions/TabButton.vue'
import ParticipantCard from './ParticipantCard.vue'

/** The main video, then the synced videos, in one list with what can be done to them; commands are emitted, not sent. */
const props = withDefaults(defineProps<{
  state: ViewState
  /** Ask before removing the main video with others; off when the parent asks itself. */
  confirmRemove?: boolean
}>(), { confirmRemove: true })
const emit = defineEmits<{ send: [message: UiMessage] }>()
defineSlots<{
  /** After the list: where to add a video, given the main video (null before there is one) and the synced videos. */
  add?: (props: { anchor: ParticipantView | null, followers: ParticipantView[] }) => unknown
}>()

const send = (message: UiMessage) => emit('send', message)
const anchor = computed(() => props.state.participants.find(p => p.role === 'anchor') ?? null)
const followers = computed(() => props.state.participants.filter(p => p.role === 'follower'))

function hover(participantId: string, on: boolean) {
  send({
    type: 'hover',
    participantId: on ? participantId : null,
  })
}
</script>

<template>
  <div class="space-y-2">
    <ParticipantCard
      v-if="anchor"
      :participant="anchor"
      :anchor-connected="anchor.status !== 'disconnected'"
      :active="state.activeTab?.participantId === anchor.id"
      :highlighted="state.highlighted === anchor.id"
      :embedded="state.player?.participantId === anchor.id"
      @hover="hover(anchor.id, $event)"
      @set-volume="send({ type: 'set-volume', participantId: anchor.id, ...$event })"
    >
      <template #actions>
        <TabButton
          :participant="anchor"
          @focus="send({ type: 'focus', participantId: anchor.id })"
          @reopen="send({ type: 'reopen', participantId: anchor.id })"
        />
        <RemoveButton
          :participant="anchor"
          :followers="followers.length"
          :confirm="confirmRemove"
          @remove="send({ type: 'remove', participantId: anchor.id })"
        />
      </template>
    </ParticipantCard>
    <ParticipantCard
      v-for="f in followers"
      :key="f.id"
      :participant="f"
      :anchor-connected="anchor != null && anchor.status !== 'disconnected'"
      :active="state.activeTab?.participantId === f.id"
      :highlighted="state.highlighted === f.id"
      :embedded="state.player?.participantId === f.id"
      @hover="hover(f.id, $event)"
      @set-offset="send({ type: 'set-offset', participantId: f.id, offset: $event })"
      @clear-offset="send({ type: 'clear-offset', participantId: f.id })"
      @nudge="send({ type: 'nudge', participantId: f.id, delta: $event })"
      @capture="send({ type: 'capture-offset', participantId: f.id })"
      @set-volume="send({ type: 'set-volume', participantId: f.id, ...$event })"
    >
      <template #actions>
        <PlayToggle
          :participant="f"
          @toggle="send({ type: 'toggle', participantId: f.id })"
          @pause="send({ type: 'set-paused', participantId: f.id, paused: $event })"
        />
        <TabButton
          :participant="f"
          @focus="send({ type: 'focus', participantId: f.id })"
          @reopen="send({ type: 'reopen', participantId: f.id })"
        />
        <RemoveButton :participant="f" :followers="0" @remove="send({ type: 'remove', participantId: f.id })" />
      </template>
    </ParticipantCard>
    <slot name="add" :anchor="anchor" :followers="followers" />
  </div>
</template>
