<script setup lang="ts">
import { usePreferredDark } from '@vueuse/core'
import { watchEffect } from 'vue'
import { browser } from 'wxt/browser'
import { useUnison } from '@/ui/useUnison'
import UnisonPanel from './UnisonPanel.vue'

const props = defineProps<{ mode: 'popup' | 'sidepanel' }>()

const dark = usePreferredDark()
watchEffect(() => document.documentElement.classList.toggle('dark', dark.value))
const { state, send, windowId } = useUnison()

/** Must run synchronously inside the click handler: both APIs require a user gesture. */
function openSidePanel() {
  const api = browser as unknown as {
    sidePanel?: { open: (options: { windowId: number }) => Promise<void> }
    sidebarAction?: { open: () => Promise<void> }
  }
  const opened
    = api.sidePanel && windowId.value !== null
      ? api.sidePanel.open({ windowId: windowId.value })
      : api.sidebarAction?.open()
  void opened?.then(() => window.close())
}

/** One player at a time: the hub opens it, or brings the open one to the front. */
function openPlayer(participantId?: string) {
  send({ type: 'open-player', participantId })
  // The message is on its way once posted; closing the popup doesn't take it back.
  if (props.mode === 'popup')
    setTimeout(() => window.close(), 50)
}
</script>

<template>
  <UnisonPanel
    :mode="mode"
    :state="state"
    @send="send"
    @open-side-panel="openSidePanel"
    @open-player="openPlayer"
  />
</template>

<style>
body {
  user-select: none;
}
</style>
