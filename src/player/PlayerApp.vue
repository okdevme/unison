<script setup lang="ts">
import { HotkeysProvider } from '@tanstack/vue-hotkeys'
import { ConfigProvider } from 'reka-ui'
import { TooltipProvider } from '@/components/ui/tooltip'
import { playerHotkeys } from './composables/hotkeys'
import { useEmbed } from './embed'
import PlayerRoot from './PlayerRoot.vue'

// In a page (page player), keys are taken where the player is: the page has its own shortcuts on the document, and
// the player's inputs are inside a shadow root that the document doesn't see into. Menus and tooltips go inside too.
const embed = useEmbed()

// Dialogs and menus handle Escape themselves (they prevent its default).
const defaults = {
  hotkey: {
    ignoreDefaultPrevented: true,
    ...(embed
      ? { target: embed.root }
      : {}),
  },
}
</script>

<template>
  <ConfigProvider :teleport-to="embed?.portal">
    <HotkeysProvider :app-hotkeys="playerHotkeys" :default-options="defaults">
      <!-- Tooltips take no pointer (main.css): they close as soon as it leaves their trigger. -->
      <TooltipProvider :delay-duration="500" disable-hoverable-content>
        <PlayerRoot />
      </TooltipProvider>
    </HotkeysProvider>
  </ConfigProvider>
</template>

<style>
body {
  user-select: none;
  overflow: hidden;
  color-scheme: dark;
}
</style>
