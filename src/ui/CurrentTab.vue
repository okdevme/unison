<script setup lang="ts">
import type { ActiveTabView, CandidateView } from '@/core/protocol'
import { PlayOff, Plus, ShieldOff } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { formatTime } from '@/lib/time'
import Tip from './Tip.vue'
import VideoCard from './VideoCard.vue'

/** Videos of the active tab that can be added, or a hint when there are none. */
const props = defineProps<{ tab: ActiveTabView | null, hasAnchor: boolean, hint?: string }>()
const emit = defineEmits<{ add: [candidate: CandidateView], highlight: [candidate: CandidateView | null] }>()

const expanded = ref(false)
const candidates = computed(() => {
  const tab = props.tab
  return !tab || tab.restricted || tab.participantId
    ? []
    : tab.candidates
})
const visible = computed(() => (expanded.value
  ? candidates.value
  : candidates.value.slice(0, 1)))
const actionLabel = computed(() => (props.hasAnchor ? 'Add to sync' : 'Use as main video'))
const reason = computed(() => {
  if (!props.tab || props.tab.participantId)
    return null
  if (props.tab.restricted)
    return { icon: ShieldOff, text: 'Unison can\'t access videos on this page.' }
  if (!props.tab.candidates.length)
    return { icon: PlayOff, text: 'No videos found in this tab.', note: 'If the page has a player, start playing it once.' }
  return null
})

const key = (c: CandidateView) => `${c.tabId}:${c.frameId}:${c.candidateId}`
const hovered = ref<string | null>(null)
const listed = computed(() => visible.value.map(key))

function hover(c: CandidateView | null) {
  hovered.value = c && key(c)
  emit('highlight', c)
}

// A row can disappear under the cursor (video added, list changed, tab switched) without a mouseleave.
watch(listed, (keys) => {
  if (hovered.value && !keys.includes(hovered.value))
    hover(null)
})
onBeforeUnmount(() => {
  if (hovered.value)
    hover(null)
})

function add(c: CandidateView) {
  hover(null)
  emit('add', c)
}

function duration(c: CandidateView) {
  if (c.duration === -1)
    return 'Live'
  if (c.duration > 0)
    return formatTime(c.duration)
  return 'Loading…'
}

function label(index: number) {
  return index === 0
    ? props.tab?.title || 'Video'
    : `Video ${index + 1}`
}
</script>

<template>
  <template v-if="tab && candidates.length">
    <VideoCard
      v-for="(c, index) in visible"
      :key="key(c)"
      :name="label(index)"
      :fav-icon-url="tab.favIconUrl"
      candidate
      actions-align="center"
      @mouseenter="hover(c)"
      @mouseleave="hover(null)"
    >
      <template #meta>
        <span class="font-mono tabular-nums">
          {{ duration(c) }} · {{ c.width }}×{{ c.height }}<span v-if="!c.paused" class="text-primary"> · playing</span>
        </span>
      </template>
      <template #actions>
        <Tip :text="actionLabel">
          <Button size="icon-sm" @click="add(c)">
            <Plus />
          </Button>
        </Tip>
      </template>
    </VideoCard>
    <button
      v-if="candidates.length > 1"
      class="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline"
      @click="expanded = !expanded"
    >
      {{ expanded ? 'Show fewer' : `Show ${candidates.length - 1} more video(s) on this page` }}
    </button>
  </template>

  <div v-else-if="hint || reason" class="text-muted-foreground space-y-2 rounded-lg border border-dashed p-3 text-sm leading-relaxed">
    <p v-if="hint">
      {{ hint }}
    </p>
    <p v-if="reason" class="flex gap-2 text-sm text-destructive">
      <component :is="reason.icon" class="size-4 shrink-0 mt-0.5" />
      <span>
        {{ reason.text }}
        <template v-if="reason.note">
          <br>
          <span class="text-xs">{{ reason.note }}</span>
        </template>
      </span>
    </p>
  </div>
</template>
