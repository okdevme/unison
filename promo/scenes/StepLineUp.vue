<script setup lang="ts">
import { Pause, Play } from '@lucide/vue'
import { formatTime } from '@/lib/time'
import ElementHighlight from '../components/ElementHighlight.vue'
import StepLayout from '../components/StepLayout.vue'
import SyncLink from '../components/SyncLink.vue'
import VideoArt from '../components/VideoArt.vue'
import { movie, offset, reaction, steps } from '../content'

const players = [
  {
    kind: 'reaction',
    video: reaction,
    time: offset,
    playing: true,
    label: steps[2].players[0],
  },
  {
    kind: 'movie',
    video: movie,
    time: 0,
    playing: false,
    label: steps[2].players[1],
  },
] as const

const mainTime = () => document.querySelector('[data-player="reaction"] [data-current-time]')
const moviePlay = () => document.querySelector('[data-player="movie"] [data-player-toggle]')
</script>

<template>
  <StepLayout :step="3" class="play-to-sync">
    <div
      v-for="p in players"
      :key="p.kind"
      :data-player="p.kind"
      :data-playing="p.playing"
      class="player"
      :class="p.kind"
      role="img"
      :aria-label="`${p.label}: ${p.video.title}. ${p.playing ? 'Playing' : 'Paused'}.`"
    >
      <div class="player-heading">
        <strong>{{ p.label }}</strong>
        <img :src="p.video.favicon" alt="">
        <span>{{ p.video.site }}</span>
      </div>
      <div class="player-picture">
        <VideoArt :kind="p.kind" />
        <div class="player-controls">
          <div class="player-progress">
            <div :style="{ width: `${100 * p.time / p.video.duration}%`, background: p.video.accent }" />
          </div>
          <div class="player-control-row">
            <div data-player-toggle class="player-toggle">
              <Pause v-if="p.playing" class="size-7 fill-current" />
              <Play v-else class="size-7 fill-current" />
            </div>
            <span data-current-time class="player-time">{{ formatTime(p.time) }}</span>
            <span class="player-duration">/ {{ formatTime(p.video.duration) }}</span>
          </div>
        </div>
      </div>
    </div>
    <SyncLink :from="mainTime" :to="moviePlay" />
    <ElementHighlight :target="mainTime" />
    <ElementHighlight :target="moviePlay" cursor />
  </StepLayout>
</template>

<style scoped>
.play-to-sync :deep(.step-copy) {
  left: 64px;
  width: 1100px;
}

.play-to-sync :deep(.step-copy p) {
  max-width: 1050px;
}

.player {
  position: absolute;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--card);
  box-shadow: 0 16px 40px rgb(0 0 0 / 0.15);
}

.player.reaction {
  left: 64px;
  top: 316px;
  width: 500px;
}

.player.movie {
  left: 684px;
  top: 348px;
  width: 524px;
}

.player-heading {
  display: flex;
  height: 44px;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  font-size: 18px;
}

.player-heading strong {
  margin-right: auto;
  font-weight: 600;
}

.player-heading img {
  width: 20px;
  height: 20px;
}

.player-heading span {
  color: var(--promo-copy);
}

.player-picture {
  position: relative;
  aspect-ratio: 16 / 9;
}

.player-controls {
  position: absolute;
  inset: auto 0 0;
  padding: 44px 16px 16px;
  background: linear-gradient(transparent, rgb(0 0 0 / 0.85));
  color: #fff;
}

.player-progress {
  height: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: rgb(255 255 255 / 0.3);
}

.player-progress > div {
  height: 100%;
}

.player-control-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}

.player-toggle {
  display: flex;
  width: 48px;
  height: 48px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: rgb(255 255 255 / 0.15);
}

.player-time {
  font-size: 30px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.player-duration {
  color: #d4d4d8;
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}
</style>
