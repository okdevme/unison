<script setup lang="ts">
import { computed, useId } from 'vue'
import { formatTime } from '@/lib/time'
import movieFrame from '../assets/movie.jpg'
import reactionFrame from '../assets/reaction.jpg'

/** Supplied video still with optional player controls. Scales to its box without changing the source image. */
const props = withDefaults(defineProps<{
  kind: 'reaction' | 'movie'
  time?: number
  duration?: number
  playing?: boolean
  controls?: boolean
  accent?: string
}>(), { time: 0, duration: 0, accent: '#8b5cf6' })

const id = useId()
const frames = { reaction: reactionFrame, movie: movieFrame }
const progress = computed(() => (props.duration
  ? Math.min(1, props.time / props.duration)
  : 0))
</script>

<template>
  <div class="relative size-full overflow-hidden">
    <img :data-video-frame="kind" :src="frames[kind]" alt="" class="absolute inset-0 size-full object-cover" draggable="false">
    <svg v-if="controls" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" class="absolute inset-0 size-full" aria-hidden="true">
      <defs>
        <linearGradient :id="id" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#000" stop-opacity="0" />
          <stop offset="1" stop-color="#000" stop-opacity="0.75" />
        </linearGradient>
      </defs>
      <rect y="132" width="320" height="48" :fill="`url(#${id})`" />
      <rect x="10" y="160" width="300" height="2.4" rx="1.2" fill="#fff" opacity="0.3" />
      <rect x="10" y="160" :width="300 * progress" height="2.4" rx="1.2" :fill="accent" />
      <circle :cx="10 + 300 * progress" cy="161.2" r="3.4" :fill="accent" />
      <path v-if="playing" d="M12 166.5 h2.4 v8 h-2.4 Z M17 166.5 h2.4 v8 h-2.4 Z" fill="#fff" />
      <path v-else d="M12 166.5 L20 170.5 L12 174.5 Z" fill="#fff" />
      <text x="28" y="173.4" fill="#fff" font-size="7" font-family="Inter Variable, sans-serif" font-weight="500">
        {{ formatTime(time) }} / {{ formatTime(duration) }}
      </text>
      <rect x="298" y="167" width="10" height="7" rx="1" fill="none" stroke="#fff" stroke-width="1.2" />
    </svg>
  </div>
</template>
