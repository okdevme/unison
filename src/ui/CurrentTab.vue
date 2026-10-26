<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Film, MonitorPlay, Plus, SearchX, ShieldOff } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import type { ActiveTabView, CandidateView } from '@/core/protocol'
import { formatTime } from '@/lib/time'

const props = defineProps<{ tab: ActiveTabView; hasAnchor: boolean }>()
const emit = defineEmits<{ add: [candidate: CandidateView]; highlight: [candidate: CandidateView | null] }>()

const expanded = ref(false)
const visible = computed(() => (expanded.value ? props.tab.candidates : props.tab.candidates.slice(0, 1)))
const actionLabel = computed(() => (props.hasAnchor ? 'Add to sync' : 'Use as main video'))

const key = (c: CandidateView) => `${c.tabId}:${c.frameId}:${c.candidateId}`
const hovered = ref<string | null>(null)
const listed = computed(() =>
  props.tab.restricted || props.tab.participantId ? [] : visible.value.map(key),
)

function hover(c: CandidateView | null) {
  hovered.value = c && key(c)
  emit('highlight', c)
}

// A row can disappear under the cursor (video added, list changed, tab switched) without a mouseleave.
watch(listed, (keys) => {
  if (hovered.value && !keys.includes(hovered.value)) hover(null)
})
onBeforeUnmount(() => {
  if (hovered.value) hover(null)
})

function add(c: CandidateView) {
  hover(null)
  emit('add', c)
}

function duration(c: CandidateView) {
  if (c.duration === -1) return 'Live'
  if (c.duration > 0) return formatTime(c.duration)
  return 'Loading…'
}
</script>

<template>
  <section class="space-y-2">
    <h2 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">This tab</h2>

    <div v-if="tab.restricted" class="text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed p-3 text-sm">
      <ShieldOff class="size-4 shrink-0" />
      Unison can’t access videos on this page.
    </div>

    <div
      v-else-if="tab.participantId"
      class="text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed p-3 text-sm"
    >
      <MonitorPlay class="size-4 shrink-0" />
      The video in this tab is already in Unison.
    </div>

    <div
      v-else-if="!tab.candidates.length"
      class="text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed p-3 text-sm"
    >
      <SearchX class="size-4 shrink-0" />
      No videos found. If the page has a player, start playing it once.
    </div>

    <template v-else>
      <div
        v-for="(c, index) in visible"
        :key="key(c)"
        class="hover:border-primary/50 flex items-center gap-3 rounded-lg border p-2.5 transition-colors"
        @mouseenter="hover(c)"
        @mouseleave="hover(null)"
      >
        <div class="bg-muted flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md">
          <img v-if="tab.favIconUrl" :src="tab.favIconUrl" alt="" class="size-4" />
          <Film v-else class="text-muted-foreground size-4" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-medium" :title="tab.title">
            {{ index === 0 ? tab.title || 'Video' : `Video ${index + 1}` }}
          </div>
          <div class="text-muted-foreground font-mono text-xs tabular-nums">
            {{ duration(c) }} · {{ c.width }}×{{ c.height }}<span v-if="!c.paused" class="text-primary"> · playing</span>
          </div>
        </div>
        <Button size="sm" @click="add(c)">
          <Plus />
          {{ actionLabel }}
        </Button>
      </div>
      <button
        v-if="tab.candidates.length > 1"
        class="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline"
        @click="expanded = !expanded"
      >
        {{ expanded ? 'Show fewer' : `Show ${tab.candidates.length - 1} more video(s) on this page` }}
      </button>
    </template>
  </section>
</template>
