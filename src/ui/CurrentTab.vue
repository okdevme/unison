<script setup lang="ts">
import type { ActiveTabView, CandidateView } from '@/core/protocol'
import { Film, PlayOff, Plus, ShieldOff } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { formatTime } from '@/lib/time'
import Tip from './Tip.vue'

/** Videos of the active tab that can be added, or a hint when there are none. */
const props = defineProps<{ tab: ActiveTabView | null, hasAnchor: boolean, hint: string }>()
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
    return { icon: ShieldOff, text: 'Unison can’t access videos on this page.' }
  if (!props.tab.candidates.length)
    return { icon: PlayOff, text: 'No videos found in this tab. If the page has a player, start playing it once.' }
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
    <div
      v-for="(c, index) in visible"
      :key="key(c)"
      class="hover:border-primary/50 flex items-center gap-3 rounded-lg border border-dashed p-2.5 transition-colors"
      @mouseenter="hover(c)"
      @mouseleave="hover(null)"
    >
      <div class="bg-muted flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md">
        <img v-if="tab.favIconUrl" :src="tab.favIconUrl" alt="" class="size-4">
        <Film v-else class="text-muted-foreground size-4" />
      </div>
      <div class="min-w-0 flex-1">
        <Tip :text="label(index)" truncated>
          <div class="truncate text-sm font-medium">
            {{ label(index) }}
          </div>
        </Tip>
        <div class="text-muted-foreground font-mono text-xs tabular-nums">
          {{ duration(c) }} · {{ c.width }}×{{ c.height }}<span v-if="!c.paused" class="text-primary"> · playing</span>
        </div>
      </div>
      <Tip :text="actionLabel">
        <Button size="sm" @click="add(c)">
          <Plus />
        </Button>
      </Tip>
    </div>
    <button
      v-if="candidates.length > 1"
      class="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline"
      @click="expanded = !expanded"
    >
      {{ expanded ? 'Show fewer' : `Show ${candidates.length - 1} more video(s) on this page` }}
    </button>
  </template>

  <div v-else class="text-muted-foreground space-y-2 rounded-lg border border-dashed p-3 text-sm leading-relaxed">
    <p>{{ hint }}</p>
    <p v-if="reason" class="flex items-center gap-2 text-xs text-destructive">
      <component :is="reason.icon" class="size-3.5 shrink-0" />
      {{ reason.text }}
    </p>
  </div>
</template>
