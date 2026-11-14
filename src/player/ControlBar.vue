<script setup lang="ts">
import { Captions, CaptionsOff, Maximize, Minimize, Pause, Play, RotateCcw, X } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { formatTime } from '@/lib/time'
import Tip from '@/ui/Tip.vue'
import { usePlayerFullscreen } from './embed'
import LayoutSelect from './LayoutSelect.vue'
import { usePlayer } from './player'
import SpeedMenu from './SpeedMenu.vue'
import Timeline from './Timeline.vue'
import { useShortcut } from './useShortcut'
import VideoMenu from './VideoMenu.vue'

/** Player controls: playback on the left, the view and layouts on the right. */
const emit = defineEmits<{ menu: [open: boolean] }>()

const player = usePlayer()
const shortcut = useShortcut()
const { isFullscreen, toggle: toggleFullscreen } = usePlayerFullscreen()

const playLabel = computed(() => (player.phase !== 'paused'
  ? 'Pause'
  : player.finished ? 'Play again' : 'Play'))
</script>

<template>
  <div class="px-4 pb-3">
    <Timeline />
    <div class="flex items-center justify-between gap-1">
      <div class="flex items-center gap-1 flex-1">
        <Tip :text="playLabel" :shortcut="shortcut('playback.toggle')">
          <span class="inline-flex">
            <Button variant="ghost" size="icon" :disabled="!player.anchor" :aria-label="playLabel" @click="player.togglePlay()">
              <Pause v-if="player.phase !== 'paused'" class="size-5 fill-current" />
              <RotateCcw v-else-if="player.finished" class="size-5" />
              <Play v-else class="size-5 fill-current" />
            </Button>
          </span>
        </Tip>
        <VideoMenu
          v-if="player.participants.length"
          @menu="emit('menu', $event)"
        />
      </div>

      <div class="flex justify-center items-center gap-1 shrink-0">
        <div class="ml-1 flex items-center gap-2 font-mono text-sm text-white/90 tabular-nums">
          <span>{{ formatTime(player.playhead) }}</span>
          <span class="text-white/50">/</span>
          <span class="text-white/70">{{ formatTime(player.range.end) }}</span>
        </div>
      </div>

      <div class="flex items-center justify-end gap-1 flex-1">
        <Tip :text="player.prefs.subtitles ? 'Hide subtitles' : 'Show subtitles'" :shortcut="shortcut('view.subtitles')">
          <Button
            variant="ghost"
            size="icon"
            :aria-pressed="player.prefs.subtitles"
            aria-label="Subtitles"
            @click="player.toggleSubtitles()"
          >
            <Captions v-if="player.prefs.subtitles" class="size-5" />
            <CaptionsOff v-else class="size-5" />
          </Button>
        </Tip>
        <SpeedMenu @menu="emit('menu', $event)" />
        <LayoutSelect @menu="emit('menu', $event)" />
        <Tip :text="isFullscreen ? 'Exit full screen' : 'Full screen'" :shortcut="shortcut('view.fullscreen')">
          <Button variant="ghost" size="icon" aria-label="Full screen" @click="toggleFullscreen()">
            <Minimize v-if="isFullscreen" class="size-5" />
            <Maximize v-else class="size-5" />
          </Button>
        </Tip>
        <Tip v-if="player.embed" text="Close the player and return to the page">
          <Button variant="ghost" size="icon" aria-label="Close the player" @click="player.embed.close()">
            <X class="size-5" />
          </Button>
        </Tip>
      </div>
    </div>
  </div>
</template>
