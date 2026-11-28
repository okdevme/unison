<script setup lang="ts">
import icon from '@/assets/icon.svg'
import BrowserWindow from '../components/BrowserWindow.vue'
import StepLayout from '../components/StepLayout.vue'
import { movie, playerStage, reaction } from '../content'
</script>

<template>
  <StepLayout :step="4" class="watch-player">
    <BrowserWindow
      class="browser-context"
      :style="{ width: `${playerStage.w * playerStage.scale + 2}px` }"
      :tabs="[
        { title: reaction.title, favicon: reaction.favicon },
        { title: movie.title, favicon: movie.favicon },
        { title: 'Unison Player', favicon: icon, active: true },
      ]"
      url="Unison Player"
    >
      <div class="player" :style="{ '--w': playerStage.w, '--h': playerStage.h, '--scale': playerStage.scale }">
        <iframe src="player.html" title="Unison Player" />
      </div>
    </BrowserWindow>
  </StepLayout>
</template>

<style scoped>
.watch-player :deep(.step-copy) {
  left: 64px;
  width: 1152px;
  text-align: center;
}

.browser-context {
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
}

.player {
  width: calc(var(--w) * var(--scale) * 1px);
  height: calc(var(--h) * var(--scale) * 1px);
  overflow: hidden;
}

.player iframe {
  width: calc(var(--w) * 1px);
  height: calc(var(--h) * 1px);
  border: 0;
  transform: scale(var(--scale));
  transform-origin: top left;
}
</style>
