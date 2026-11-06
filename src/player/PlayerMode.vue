<script setup lang="ts">
import type { Rect } from '@/core/layout'
import { Clapperboard, Loader2 } from '@lucide/vue'
import { useElementBounding, useIdle } from '@vueuse/core'
import { computed, onBeforeUnmount, ref } from 'vue'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import ControlBar from './ControlBar.vue'
import LayoutCanvas from './LayoutCanvas.vue'
import { usePlayer } from './player'
import VideoOverlay from './VideoOverlay.vue'
import VideoStrip from './VideoStrip.vue'
import VideoTile from './VideoTile.vue'

/** Watching: the videos fill the window, controls show on activity. Videos can be moved and resized right here. */
const player = usePlayer()
const { idle } = useIdle(2500)
const interacting = ref(false)
const menus = ref(0)
const overControls = ref(false)

const controls = computed(() => !interacting.value && (
  !idle.value || player.phase !== 'playing' || overControls.value || menus.value > 0 || !player.participants.length
))

function menu(open: boolean) {
  menus.value = Math.max(0, menus.value + (open
    ? 1
    : -1))
}

const strip = ref<HTMLElement>()
const bar = ref<HTMLElement>()
const stripBox = useElementBounding(strip)
const barBox = useElementBounding(bar)

/** Rows of the canvas that the strip and the controls leave free, in canvas px. */
function free(canvas: Rect) {
  return {
    top: (strip.value ? stripBox.bottom.value : 0) - canvas.y,
    bottom: barBox.top.value - canvas.y,
  }
}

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
  }, 100)
}

function expand(slotId: string) {
  if (tapTimer)
    clearTimeout(tapTimer)
  tapTimer = null
  player.expand(slotId)
}

// function hover(view: SlotView | null) {
//   player.hover(view?.participant?.id ?? null)
// }

onBeforeUnmount(() => {
  if (tapTimer)
    clearTimeout(tapTimer)
})
</script>

<template>
  <div class="relative h-screen w-screen overflow-hidden bg-black" :class="!controls && 'cursor-none'">
    <LayoutCanvas
      class="absolute inset-0"
      :layout="player.layout"
      :slots="player.slots"
      :highlighted="player.highlighted"
      :picture-ratio="player.pictureRatio"
      @rect="player.setRect"
      @expand="expand"
      @tap="tap"
      @interacting="interacting = $event"
    >
      <template #tile="{ view, picture }">
        <VideoTile
          :participant="view.participant!"
          :mirror="player.mirrors.get(view.participant!.id)"
          :picture="picture"
          :subtitles="player.prefs.subtitles"
          :highlighted="player.highlighted === view.participant!.id"
          @wake="player.wake(view.participant!.id)"
          @reopen="player.send({ type: 'reopen', participantId: view.participant!.id })"
        />
      </template>
      <template #overlay="{ view, rect, canvas }">
        <VideoOverlay v-if="controls" :key="view.participant!.id" :view="view" :rect="rect" :canvas="canvas" :free="free(canvas)" />
      </template>
    </LayoutCanvas>

    <Empty v-if="player.state && !player.participants.length" class="absolute inset-0 m-auto h-fit">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Clapperboard />
        </EmptyMedia>
        <EmptyTitle>No videos yet</EmptyTitle>
        <EmptyDescription>
          Open a tab with a video and add it in the Unison popup, then add the videos to sync with it.
          They show up here.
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

    <!-- Only the controls themselves take the pointer: the videos under the shades stay draggable. -->
    <div
      v-if="player.cards.length"
      class="pointer-events-none absolute inset-x-0 top-0 bg-linear-to-b from-black/60 to-transparent px-3 pt-3 pb-10 transition-opacity duration-300"
      :class="controls ? 'opacity-100' : 'opacity-0'"
    >
      <div
        ref="strip"
        class="w-fit max-w-full"
        :class="controls && 'pointer-events-auto'"
        @pointerenter="overControls = true"
        @pointerleave="overControls = false"
      >
        <VideoStrip />
      </div>
    </div>

    <div
      class="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 via-black/40 to-transparent pt-16 transition-opacity duration-300"
      :class="controls ? 'opacity-100' : 'opacity-0'"
    >
      <div
        ref="bar"
        :class="controls && 'pointer-events-auto'"
        @pointerenter="overControls = true"
        @pointerleave="overControls = false"
      >
        <ControlBar @menu="menu" />
      </div>
    </div>
  </div>
</template>
