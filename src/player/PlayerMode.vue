<script setup lang="ts">
import { ArrowLeft, Clapperboard, Loader2 } from '@lucide/vue'
import { useElementBounding, useIdle } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watchEffect } from 'vue'
import icon from '@/assets/icon.svg'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { cn } from '@/lib/utils.ts'
import Tip from '@/ui/Tip.vue'
import LayoutCanvas from './canvas/LayoutCanvas.vue'
import VideoOverlay from './canvas/VideoOverlay.vue'
import VideoTile from './canvas/VideoTile.vue'
import { useShortcut } from './composables/useShortcut'
import ControlBar from './controls/ControlBar.vue'
import { usePlayerFullscreen } from './embed'
import { usePlayer } from './store/player'

/** Watching: the videos fill the window, controls show on activity. Videos can be moved and resized right here. */
const player = usePlayer()
const shortcut = useShortcut()
const { toggle: toggleFullscreen } = usePlayerFullscreen()
const { idle } = useIdle(2500)
const interacting = ref(false)
const menus = ref(0)
const overControls = ref(false)
/** The pointer rests on the card of a video: like the control bar, it keeps the controls shown. */
const overOverlay = ref(false)

const controls = computed(() => !interacting.value && (
  !idle.value
  || player.phase !== 'playing'
  || player.waiting
  || overControls.value
  || overOverlay.value
  || menus.value > 0
  || !player.participants.length
))

// Hidden for idleness only: a drag keeps the places of inactive videos in Auto.
watchEffect(() => (player.collapsed = !controls.value && !interacting.value))
onBeforeUnmount(() => (player.collapsed = false))

function menu(open: boolean) {
  menus.value = Math.max(0, menus.value + (open
    ? 1
    : -1))
}

const bar = ref<HTMLElement>()
const barBox = useElementBounding(bar)

/** A click plays or pauses unless it turns out to be a double click. */
let tapTimer: ReturnType<typeof setTimeout> | null = null
function tap() {
  if (tapTimer) {
    clearTimeout(tapTimer)
    tapTimer = null
    return
  }
  tapTimer = setTimeout(() => {
    tapTimer = null
    player.togglePlay()
  }, 200)
}

function doubleTap() {
  void toggleFullscreen()
}
</script>

<template>
  <div class="relative h-screen w-screen overflow-hidden bg-black">
    <LayoutCanvas
      class="absolute inset-0"
      :layout="player.layout"
      :slots="player.slots"
      :annotated="player.slotsShown"
      :quiet="!controls && !interacting"
      :highlighted="player.highlighted"
      :highlighted-slot="player.hoveredSlot"
      :picture-ratio="player.pictureRatio"
      @rect="player.setRect"
      @dbltap="doubleTap"
      @tap="tap"
      @interacting="interacting = $event"
    >
      <template #tile="{ view, picture, hovered, square }">
        <VideoTile
          :participant="view.participant!"
          :mirror="player.mirrors.get(view.participant!.id)"
          :picture="picture"
          :subtitles="player.prefs.subtitles"
          :highlighted="player.highlighted === view.participant!.id"
          :square="square"
          :hidden="view.hidden"
          :inactive="(hovered && controls) || interacting ? 'show' : controls ? 'fade' : 'hide'"
          @wake="player.wake(view.participant!.id)"
          @unblock="player.send({ type: 'unblock', participantId: view.participant!.id })"
          @focus="player.send({ type: 'focus', participantId: view.participant!.id })"
          @reopen="player.send({ type: 'reopen', participantId: view.participant!.id })"
          @open-page="player.send({ type: 'open-player', participantId: view.participant!.id })"
        />
      </template>
      <template #overlay="{ view, rect, canvas }">
        <VideoOverlay
          v-if="controls"
          :key="view.participant!.id"
          :view="view"
          :rect="rect"
          :canvas="canvas"
          :bottom="barBox.top.value - canvas.y"
          @over="overOverlay = $event"
        />
      </template>
    </LayoutCanvas>

    <Empty v-if="player.state && !player.participants.length" class="absolute inset-0 m-auto h-fit">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Clapperboard />
        </EmptyMedia>
        <EmptyTitle>No videos yet</EmptyTitle>
        <EmptyDescription>
          Add a video to begin.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
    <div v-else-if="!player.state" class="text-muted-foreground absolute inset-0 flex items-center justify-center gap-2 text-sm">
      <Loader2 class="size-4 animate-spin" /> Connecting…
    </div>

    <div
      v-if="player.phase === 'buffering'"
      class="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <Loader2 class="size-12 animate-spin text-white/80 drop-shadow" />
    </div>

    <!-- Only the controls themselves take the pointer: the videos under the shade stay draggable. Above the slots, whose
         handles would otherwise cover the controls. -->
    <div
      class="pointer-events-none absolute inset-x-0 bottom-0 z-40 bg-linear-to-t from-black/80 via-black/40 to-transparent pt-16 transition-opacity duration-300"
      :class="controls ? 'opacity-100' : 'opacity-0'"
    />
    <div
      class="pointer-events-none absolute top-0 left-0 z-40 h-36 w-96 bg-[radial-gradient(ellipse_at_top_left,rgb(0_0_0/0.75),rgb(0_0_0/0.35)_40%,transparent_70%)] transition-opacity duration-300"
      :class="controls ? 'opacity-100' : 'opacity-0'"
    />
    <div
      class="absolute top-0 left-0 z-40 flex items-center gap-2 py-3 pr-2 h-14 transition-opacity duration-300"
      :class="cn(controls ? 'opacity-100' : 'opacity-0', player.embed ? 'pl-3' : 'pl-6')"
      @pointermove="overControls = true"
      @pointerleave="overControls = false"
    >
      <Tip v-if="player.embed" text="Close the player" :shortcut="shortcut('view.close')">
        <Button variant="ghost" size="icon-sm" aria-label="Close the player" @click="player.close()">
          <ArrowLeft class="size-5" />
        </Button>
      </Tip>
      <img :src="icon" alt="" class="size-5" draggable="false">
      <span class="font-semibold tracking-tight text-base text-white">Unison Player</span>
    </div>
    <div
      ref="bar"
      class="absolute inset-x-0 bottom-0 z-40 transition-opacity duration-300"
      :class="controls ? 'opacity-100' : 'opacity-0'"
      @pointermove="overControls = true"
      @pointerleave="overControls = false"
    >
      <ControlBar @menu="menu" />
    </div>
  </div>
</template>
