<script setup lang="ts">
import type { UiMessage, ViewState } from '@/core/protocol'
import UnisonPanel from '@/panel/UnisonPanel.vue'

/** Enlarge the real UI independently of the browser fragments around it. */
withDefaults(defineProps<{ state: ViewState, mode?: 'popup' | 'sidepanel', scale?: number }>(), {
  mode: 'popup',
  scale: 1.6,
})
const emit = defineEmits<{ highlight: [on: boolean] }>()

function send(message: UiMessage) {
  if (message.type === 'highlight')
    emit('highlight', message.candidateId !== null)
}
</script>

<template>
  <div class="extension-panel bg-background relative z-10 overflow-hidden rounded-2xl border" :style="{ width: `${(mode === 'popup' ? 400 : 380) * scale + 2}px` }">
    <div :style="{ zoom: scale }">
      <UnisonPanel :mode="mode" :state="state" @send="send" />
    </div>
  </div>
</template>

<style scoped>
.extension-panel {
  box-shadow: 0 3cqw 6cqw rgb(0 0 0 / 0.5);
}

/* A store image shows the side panel's contents, not a viewport-height sidebar. */
.extension-panel :deep(.min-h-screen) {
  min-height: 0;
}
</style>
