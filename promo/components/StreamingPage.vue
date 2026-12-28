<script setup lang="ts">
import { ArrowLeft, Captions, Flag, Gauge, Maximize, Pause, Play, RotateCcw, RotateCw, Volume2 } from '@lucide/vue'
import { computed } from 'vue'
import { formatTime } from '@/lib/time'
import { movie } from '../content'
import VideoArt from './VideoArt.vue'
import VideoHighlight from './VideoHighlight.vue'

/** Streaming site's full-window player with the movie, its controls shown as when paused. */
const props = defineProps<{ time: number, playing?: boolean, highlight?: boolean }>()

const progress = computed(() => Math.min(1, props.time / movie.duration))
</script>

<template>
  <div class="relative h-full overflow-hidden bg-black text-white">
    <div class="absolute inset-0 flex items-center">
      <div class="aspect-video w-full">
        <VideoArt kind="movie" />
      </div>
    </div>
    <VideoHighlight v-if="highlight" />

    <div class="absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent px-5 pt-4 pb-10">
      <ArrowLeft class="size-7" :stroke-width="2.25" />
      <Flag class="size-6" />
    </div>

    <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-5 pt-16 pb-7">
      <div class="flex items-center gap-4">
        <div class="relative h-1 flex-1 bg-white/35">
          <div class="h-full bg-[#e50914]" :style="{ width: `${100 * progress}%` }" />
          <div class="absolute top-1/2 size-3.5 -translate-1/2 rounded-full bg-[#e50914]" :style="{ left: `${100 * progress}%` }" />
        </div>
        <span class="text-sm font-medium tabular-nums">{{ formatTime(movie.duration - time) }}</span>
      </div>
      <div class="mt-4 flex items-center gap-6">
        <Pause v-if="playing" class="size-7 fill-current" />
        <Play v-else class="size-7 fill-current" />
        <div class="relative">
          <RotateCcw class="size-7" :stroke-width="1.75" />
          <span class="absolute inset-0 grid place-items-center pt-0.5 text-[9px] font-bold">10</span>
        </div>
        <div class="relative">
          <RotateCw class="size-7" :stroke-width="1.75" />
          <span class="absolute inset-0 grid place-items-center pt-0.5 text-[9px] font-bold">10</span>
        </div>
        <Volume2 class="size-7" />
        <div class="min-w-0 flex-1 truncate text-center text-base font-medium">
          {{ movie.title }}
        </div>
        <Captions class="size-7" />
        <Gauge class="size-7" />
        <Maximize class="size-7" />
      </div>
    </div>
  </div>
</template>
