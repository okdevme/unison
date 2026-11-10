<script setup lang="ts">
import { HotkeysProvider } from '@tanstack/vue-hotkeys'
import { TooltipProvider } from '@/components/ui/tooltip'
import { playerHotkeys } from './hotkeys'
import PlayerRoot from './PlayerRoot.vue'

// Dialogs and menus handle Escape themselves (they prevent its default).
const defaults = {
  hotkey: { ignoreDefaultPrevented: true },
}
</script>

<template>
  <HotkeysProvider :app-hotkeys="playerHotkeys" :default-options="defaults">
    <!-- Tooltips take no pointer (main.css): they close as soon as it leaves their trigger. -->
    <TooltipProvider :delay-duration="500" disable-hoverable-content>
      <PlayerRoot />
    </TooltipProvider>
  </HotkeysProvider>
</template>

<style>
body {
  user-select: none;
  overflow: hidden;
  color-scheme: dark;
}
</style>
