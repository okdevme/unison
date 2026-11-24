<script setup lang="ts">
import type { UiMessage, ViewState } from '@/core/protocol'
import { computed } from 'vue'
import PlayToggle from './actions/PlayToggle.vue'
import RemoveButton from './actions/RemoveButton.vue'
import TabButton from './actions/TabButton.vue'
import ParticipantCard from './ParticipantCard.vue'

/** The main video and the synced videos, with what can be done to them; commands are emitted, not sent. */
const props = withDefaults(defineProps<{
  state: ViewState
  /** Ask before removing the main video with others; off when the parent asks itself. */
  confirmRemove?: boolean
}>(), { confirmRemove: true })
const emit = defineEmits<{ send: [message: UiMessage] }>()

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
  <div class="space-y-5">
    <section v-if="anchor || $slots['no-anchor']" class="space-y-2">
      <h2 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
        Main video
      </h2>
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
      <slot v-else name="no-anchor" />
    </section>

    <section v-if="anchor && (followers.length > 0 || $slots.add)" class="space-y-2">
      <h2 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
        Synced videos
      </h2>
      <ParticipantCard
        v-for="f in followers"
        :key="f.id"
        :participant="f"
        :anchor-connected="anchor.status !== 'disconnected'"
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
      <slot name="add" />
    </section>
  </div>
</template>
