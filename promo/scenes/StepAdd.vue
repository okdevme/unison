<script setup lang="ts">
import { onMounted, ref } from 'vue'
import BrowserWindow from '../components/BrowserWindow.vue'
import ElementHighlight from '../components/ElementHighlight.vue'
import ExtensionPanel from '../components/ExtensionPanel.vue'
import StepLayout from '../components/StepLayout.vue'
import StreamingPage from '../components/StreamingPage.vue'
import { movie, reaction } from '../content'
import { hover } from '../lib'
import { addMovie } from '../states'

const highlight = ref(false)
const addButton = () => document.querySelector('[data-popup] .border-dashed button')

onMounted(() => setTimeout(() => hover(addButton()), 50))
</script>

<template>
  <StepLayout :step="2" class="add-movie">
    <BrowserWindow
      class="browser-context"
      :tabs="[{ title: reaction.title, favicon: reaction.favicon }, { title: movie.title, favicon: movie.favicon, active: true }]"
      :url="movie.url"
      extension-active
    >
      <StreamingPage class="context-page" :time="0" :highlight="highlight" compact />
      <template #overlay>
        <ExtensionPanel data-popup class="movie-panel" :state="addMovie" :scale="1.55" @highlight="highlight = $event" />
      </template>
    </BrowserWindow>
    <ElementHighlight :target="addButton" cursor />
  </StepLayout>
</template>

<style scoped>
.add-movie :deep(.step-copy) {
  top: 50%;
  left: 774px;
  width: 450px;
  transform: translateY(-50%);
}

.movie-panel {
  position: absolute;
  right: 52px;
  top: 4px;
}

.browser-context {
  left: 24px;
  top: 154px;
  width: 704px;
  height: 656px;
}
</style>
