<script setup lang="ts">
import ExtensionPanel from '../components/ExtensionPanel.vue'
import StepLayout from '../components/StepLayout.vue'
import VideoArt from '../components/VideoArt.vue'
import { movie, offset, reaction, syncedAt } from '../content'
import { synced } from '../states'

const panes = [
  { video: reaction, kind: 'reaction', time: syncedAt },
  { video: movie, kind: 'movie', time: syncedAt - offset },
] as const
</script>

<template>
  <StepLayout :step="4" class="watch-synced">
    <div v-for="p in panes" :key="p.kind" class="video-fragment" :class="p.kind">
      <div class="video-site">
        <img :src="p.video.favicon" alt="">
        {{ p.video.host }}
      </div>
      <div class="aspect-video">
        <VideoArt :kind="p.kind" :time="p.time" :duration="p.video.duration" :accent="p.video.accent" playing controls />
      </div>
    </div>
    <ExtensionPanel data-side class="synced-panel" mode="sidepanel" :state="synced" :scale="1.55" />
  </StepLayout>
</template>

<style scoped>
.watch-synced :deep(.step-copy) {
  left: 64px;
  width: 530px;
}

.synced-panel {
  position: absolute;
  left: 644px;
  top: 174px;
}

.video-fragment {
  position: absolute;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--card);
  box-shadow: 0 16px 40px rgb(0 0 0 / 0.12);
}

.video-fragment.reaction {
  left: 48px;
  top: 326px;
  width: 360px;
  transform: rotate(-5deg);
}

.video-fragment.movie {
  left: 286px;
  top: 466px;
  width: 300px;
  transform: rotate(5deg);
}

.video-site {
  display: flex;
  height: 40px;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  color: var(--promo-copy);
  font-size: 18px;
}

.video-site img {
  width: 20px;
  height: 20px;
}
</style>
