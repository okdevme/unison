<script setup lang="ts">
import { usePreferredDark } from '@vueuse/core'
import { watchEffect } from 'vue'
import { browser } from 'wxt/browser'
import UnisonPanel from './UnisonPanel.vue'
import { useUnison } from './useUnison'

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

/** One player tab: an open one is brought to the front. */
async function openPlayer() {
  const url = browser.runtime.getURL('/player.html')
  const tabs = await browser.tabs.query({})
  const open = tabs.find(tab => tab.url?.startsWith(url))
  if (open?.id !== undefined) {
    await browser.tabs.update(open.id, { active: true })
    if (open.windowId !== undefined)
      await browser.windows.update(open.windowId, { focused: true })
  }
  else {
    await browser.tabs.create({ url })
  }
  if (props.mode === 'popup')
    window.close()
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
