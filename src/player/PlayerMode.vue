<script setup lang="ts">
import { Clapperboard, Loader2 } from '@lucide/vue'
import { useElementBounding, useIdle } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watchEffect } from 'vue'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import ControlBar from './ControlBar.vue'
import { usePlayerFullscreen } from './embed'
import LayoutCanvas from './LayoutCanvas.vue'
import { usePlayer } from './player'
import VideoOverlay from './VideoOverlay.vue'
import VideoTile from './VideoTile.vue'

/** Watching: the videos fill the window, controls show on activity. Videos can be moved and resized right here. */
const player = usePlayer()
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
          :inactive="hovered && controls ? 'show' : controls ? 'fade' : 'hide'"
          @wake="player.wake(view.participant!.id)"
          @reopen="player.send({ type: 'reopen', participantId: view.participant!.id })"
          @open-page="player.send({ type: 'open-page-player', participantId: view.participant!.id })"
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
