<script setup lang="ts">
import { onMounted, ref } from 'vue'
import BrowserWindow from '../components/BrowserWindow.vue'
import ElementHighlight from '../components/ElementHighlight.vue'
import ExtensionPanel from '../components/ExtensionPanel.vue'
import ReactionPage from '../components/ReactionPage.vue'
import StepLayout from '../components/StepLayout.vue'
import { movie, offset, reaction } from '../content'
import { hover } from '../lib'
import { pickMain } from '../states'

const highlight = ref(false)
const addButton = () => document.querySelector('[data-popup] .border-dashed button')

onMounted(() => setTimeout(() => hover(addButton()), 50))
</script>

<template>
  <StepLayout :step="1" class="pick-main">
    <BrowserWindow
      class="browser-context"
      :tabs="[{ title: reaction.title, favicon: reaction.favicon, active: true }, { title: movie.title, favicon: movie.favicon }]"
      :url="reaction.url"
      extension-active
    >
      <ReactionPage class="context-page" :time="offset" :highlight="highlight" compact />
      <template #overlay>
        <ExtensionPanel data-popup class="main-panel" :state="pickMain" :scale="1.55" @highlight="highlight = $event" />
      </template>
    </BrowserWindow>
    <ElementHighlight :target="addButton" cursor />
  </StepLayout>
</template>

<style scoped>
.pick-main :deep(.step-copy) {
  top: 50%;
  width: 418px;
  transform: translateY(-50%);
}

.browser-context {
  /* Centered vertically, with room for its shadow (13px above, 63px below, 38px at the sides). */
  right: 60px;
  top: 80px;
  width: 690px;
  height: 640px;
}

.main-panel {
  position: absolute;
  right: 40px;
  top: 4px;
}
</style>
