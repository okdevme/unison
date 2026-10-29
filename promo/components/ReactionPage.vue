<script setup lang="ts">
import { Bell, Search, Share2, ThumbsUp } from '@lucide/vue'
import { formatTime } from '@/lib/time'
import { offset, reaction } from '../content'
import VideoArt from './VideoArt.vue'
import VideoHighlight from './VideoHighlight.vue'

/** Fake video site with the reaction video. */
defineProps<{ time: number, playing?: boolean, highlight?: boolean, compact?: boolean }>()

const recommendations = [
  ['Reacting to every Oscar winner of 2024', 'Mia Reacts', '#7c3aed'],
  ['THE LONG ORBIT ending explained', 'Frame by Frame', '#0f766e'],
  ['First time watching INTERSTELLAR', 'Mia Reacts', '#b45309'],
  ['Top 10 space movie moments', 'CineLab', '#be123c'],
  ['Behind the scenes: building the orbit', 'Studio Notes', '#1d4ed8'],
]
</script>

<template>
  <div class="bg-background text-foreground flex h-full flex-col">
    <div class="flex h-12 shrink-0 items-center gap-4 px-5">
      <div class="flex items-center gap-1.5 font-bold tracking-tight">
        <img :src="reaction.favicon" alt="" class="size-6">
        {{ reaction.site }}
      </div>
      <div v-if="!compact" class="bg-muted text-muted-foreground mx-auto flex h-8 w-80 items-center gap-2 rounded-full px-4 text-sm">
        Search
        <Search class="ml-auto size-4" />
      </div>
      <Bell v-if="!compact" class="text-muted-foreground size-5" />
    </div>

    <div class="flex min-h-0 flex-1 gap-5" :class="compact ? 'px-3' : 'px-6'">
      <div class="min-w-0 flex-1">
        <div class="relative aspect-video rounded-xl bg-black">
          <VideoArt kind="reaction" :time="time" :duration="reaction.duration" :playing="playing" :accent="reaction.accent" controls />
          <VideoHighlight v-if="highlight" />
        </div>
        <h1 class="mt-3 leading-snug font-semibold" :class="compact ? 'text-sm' : 'text-lg'">
          {{ reaction.title }}
        </h1>
        <div class="mt-3 flex items-center gap-3">
          <img src="../assets/channel-icon.jpg" alt="" class="size-9 shrink-0 rounded-full bg-gradient-to-br from-fuchsia-500 to-violet-600">
          <div class="min-w-0">
            <div class="text-sm font-medium">
              {{ reaction.channel }}
            </div>
            <div class="text-muted-foreground text-xs">
              {{ reaction.subscribers }}
            </div>
          </div>
          <div v-if="!compact" class="bg-foreground text-background ml-2 rounded-full px-4 py-1.5 text-sm font-medium">
            Subscribe
          </div>
          <div v-if="!compact" class="ml-auto flex gap-2">
            <div class="bg-muted flex items-center gap-2 rounded-full px-4 py-1.5 text-sm">
              <ThumbsUp class="size-4" /> 48K
            </div>
            <div class="bg-muted flex items-center gap-2 rounded-full px-4 py-1.5 text-sm">
              <Share2 class="size-4" /> Share
            </div>
          </div>
        </div>
        <div v-if="!compact" class="bg-muted mt-3 rounded-xl p-3 text-sm">
          <div class="font-medium">
            {{ reaction.views }}
          </div>
          <div class="text-muted-foreground mt-1">
            Movie not included: press play on your copy when I count down at {{ formatTime(offset) }}!
          </div>
        </div>
      </div>

      <div v-if="!compact" class="w-72 shrink-0 space-y-3">
        <div v-for="[title, channel, color] in recommendations" :key="title" class="flex gap-2">
          <div class="aspect-video w-32 shrink-0 rounded-lg" :style="{ background: `linear-gradient(135deg, ${color}, #18181b)` }" />
          <div class="min-w-0 text-xs">
            <div class="line-clamp-2 font-medium">
              {{ title }}
            </div>
            <div class="text-muted-foreground mt-1">
              {{ channel }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
