<script setup lang="ts">
import type { PlayerHotkey } from './composables/hotkeys'
import { HotkeysProvider, useAppHotkeys, useHotkeys } from '@tanstack/vue-hotkeys'
import { useEventListener } from '@vueuse/core'
import { ref } from 'vue'
import { useMenuOpen } from './composables/useMenuOpen'
import AspectDialog from './dialogs/AspectDialog.vue'
import ConfirmDialog from './dialogs/ConfirmDialog.vue'
import NameDialog from './dialogs/NameDialog.vue'
import ShortcutsDialog from './dialogs/ShortcutsDialog.vue'
import EditMode from './editor/EditMode.vue'
import { usePlayerFullscreen } from './embed'
import PlayerMode from './PlayerMode.vue'
import { providePlayer } from './store/player'

const player = providePlayer()
const hotkeys = useAppHotkeys()
const { isFullscreen, toggle: toggleFullscreen } = usePlayerFullscreen()
const shortcuts = ref(false)
const menuOpen = useMenuOpen()

const seekBy = (delta: number) => player.seek(player.now() + delta)
const seekTo = (fraction: number) => player.seek(player.range.start + (player.range.end - player.range.start) * fraction)
const on = (id: PlayerHotkey, callback: () => unknown) => ({ hotkey: hotkeys.value[id], callback })

useHotkeys(() => [
  on('playback.toggle', player.togglePlay),
  on('playback.toggleSpace', player.togglePlay),
  on('playback.back10', () => seekBy(-10)),
  on('playback.forward10', () => seekBy(10)),
  on('playback.back5', () => seekBy(-5)),
  on('playback.forward5', () => seekBy(5)),
  on('playback.previousFrame', () => player.stepFrame(-1)),
  on('playback.nextFrame', () => player.stepFrame(1)),
  on('playback.slower', () => player.changeSpeed(-1)),
  on('playback.faster', () => player.changeSpeed(1)),
  on('playback.start', () => seekTo(0)),
  on('playback.end', () => seekTo(1)),
  ...Array.from({ length: 10 }, (_, n) => on(`playback.seek${n}` as PlayerHotkey, () => seekTo(n / 10))),
  on('view.fullscreen', toggleFullscreen),
  on('view.subtitles', player.toggleSubtitles),
  on('view.shortcuts', () => (shortcuts.value = true)),
  // Escape leaves full screen first (the browser's), then edit mode (its own), then the embedded player.
  ...(player.embed && player.mode === 'player'
    ? [
        on('view.close', () => !isFullscreen.value && player.close()),
      ]
    : []),
  on('layout.auto', player.toggleAuto),
  on('layout.edit', () => (player.mode = player.mode === 'edit'
    ? 'player'
    : 'edit')),
  on('layout.undo', player.undo),
  on('layout.redo', player.redo),
  on('layout.redoAlt', player.redo),
  on('layout.save', () => player.save()),
  on('layout.saveAs', () => player.saveAs()),
], () => ({ enabled: !menuOpen.value }))

// Unsaved layouts live only in this player, unless it handed them over to the one taking its place.
useEventListener(window, 'beforeunload', (e: BeforeUnloadEvent) => {
  if (player.library.hasPending && !player.handedOff)
    e.preventDefault()
})
</script>

<template>
  <EditMode v-if="player.mode === 'edit'" />
  <PlayerMode v-else />

  <HotkeysProvider v-if="player.dialogs.name" scope="name-dialog" exclusive>
    <NameDialog :key="player.dialogs.name.id" :request="player.dialogs.name" />
  </HotkeysProvider>
  <HotkeysProvider v-if="player.dialogs.confirm" scope="confirm-dialog" exclusive>
    <ConfirmDialog :key="player.dialogs.confirm.id" :request="player.dialogs.confirm" />
  </HotkeysProvider>
  <HotkeysProvider v-if="player.dialogs.aspect" scope="aspect-dialog" exclusive>
    <AspectDialog :key="player.dialogs.aspect.id" :request="player.dialogs.aspect" />
  </HotkeysProvider>
  <HotkeysProvider v-if="shortcuts" scope="shortcuts-dialog" exclusive>
    <ShortcutsDialog @close="shortcuts = false" />
  </HotkeysProvider>
</template>
