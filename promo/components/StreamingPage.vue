<script setup lang="ts">
import { Bookmark, Play, Search } from '@lucide/vue'
import { movie } from '../content'
import VideoArt from './VideoArt.vue'
import VideoHighlight from './VideoHighlight.vue'

/** Fake streaming site with the movie. Always dark, like most of them. */
defineProps<{ time: number, playing?: boolean, highlight?: boolean, compact?: boolean }>()

const similar = [
  '#7c2d12',
  '#1e3a8a',
  '#4c1d95',
  '#134e4a',
  '#831843',
  '#3f3f46',
]
</script>

<template>
  <div class="flex h-full flex-col bg-[#0b0d12] text-zinc-100">
    <div class="flex h-12 shrink-0 items-center gap-6 px-6 text-sm">
      <div class="flex items-center gap-1.5 text-base font-extrabold tracking-[0.2em] text-teal-400 uppercase">
        <img :src="movie.favicon" alt="" class="size-6">
        {{ movie.site }}
      </div>
      <template v-if="!compact">
        <span>Movies</span>
        <span class="text-zinc-400">Series</span>
        <span class="text-zinc-400">My list</span>
        <Search class="ml-auto size-4 text-zinc-400" />
      </template>
    </div>

    <div class="min-h-0 flex-1" :class="compact ? 'px-3' : 'flex gap-6 px-6'">
      <div class="min-w-0 flex-1">
        <div class="relative aspect-video rounded-lg bg-black">
          <VideoArt kind="movie" :time="time" :duration="movie.duration" :playing="playing" :accent="movie.accent" controls />
          <VideoHighlight v-if="highlight" />
        </div>
        <div v-if="compact" class="mt-3 text-sm font-semibold">
          {{ movie.title }}
        </div>
      </div>

      <div v-if="!compact" class="w-80 shrink-0">
        <div class="text-2xl font-bold">
          {{ movie.title }}
        </div>
        <div class="mt-2 flex flex-wrap gap-1.5">
          <span v-for="m in movie.meta" :key="m" class="rounded bg-white/10 px-2 py-0.5 text-xs text-zinc-300">{{ m }}</span>
        </div>
        <p class="mt-3 text-sm leading-relaxed text-zinc-400">
          {{ movie.synopsis }}
        </p>
        <div class="mt-4 flex gap-2">
          <div class="flex items-center gap-2 rounded-md bg-teal-500 px-4 py-2 text-sm font-semibold text-black">
            <Play class="size-4 fill-current" /> Resume
          </div>
          <div class="flex items-center gap-2 rounded-md bg-white/10 px-4 py-2 text-sm">
            <Bookmark class="size-4" /> My list
          </div>
        </div>
        <div class="mt-5 text-xs font-semibold tracking-wide text-zinc-400 uppercase">
          More like this
        </div>
        <div class="mt-2 grid grid-cols-3 gap-2">
          <div v-for="c in similar" :key="c" class="aspect-[2/3] rounded-md" :style="{ background: `linear-gradient(160deg, ${c}, #0b0d12)` }" />
        </div>
      </div>
    </div>
  </div>
</template>
