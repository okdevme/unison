<script setup lang="ts">
import { ArrowLeft, Maximize2, X } from '@lucide/vue'
import { formatForDisplay, useHotkey } from '@tanstack/vue-hotkeys'
import { Button } from '@/components/ui/button'
import { isFull } from '@/core/layout/geometry'
import LayoutCanvas from '@/player/canvas/LayoutCanvas.vue'
import VideoTile from '@/player/canvas/VideoTile.vue'
import { useMenuOpen } from '@/player/composables/useMenuOpen'
import { usePlayer } from '@/player/store/player'
import Tip from '@/ui/Tip.vue'
import EditorBar from './EditorBar.vue'
import LayoutList from './LayoutList.vue'
import SlotStrip from './SlotStrip.vue'

/** Editing layouts. The videos keep playing in their slots. */
const player = usePlayer()
const menuOpen = useMenuOpen()

useHotkey('Escape', () => (player.mode = 'player'), () => ({ enabled: !menuOpen.value }))
</script>

<template>
  <div class="bg-background flex h-screen flex-col">
    <header class="flex h-14 shrink-0 items-center gap-2 px-3">
      <Tip text="Back to the player" :shortcut="formatForDisplay('Escape')">
        <Button variant="ghost" size="icon-sm" aria-label="Back to the player" @click="player.mode = 'player'">
          <ArrowLeft class="size-5" />
        </Button>
      </Tip>
      <h1 class="text-base font-semibold tracking-tight">
        Layouts
      </h1>
    </header>

    <div class="flex min-h-0 flex-1 gap-6 px-6 pb-6">
      <main class="flex min-w-0 flex-1 flex-col gap-3">
        <SlotStrip />
        <div class="min-h-0 flex-1">
          <LayoutCanvas
            editor
            :layout="player.layout"
            :slots="player.slots"
            :highlighted="player.highlighted"
            :highlighted-slot="player.hoveredSlot"
            :picture-ratio="player.pictureRatio"
            @rect="player.setRect"
            @dbltap="id => id && player.expand(id)"
            @add="player.addSlot"
          >
            <template #tile="{ view, picture }">
              <VideoTile
                :participant="view.participant!"
                :mirror="player.mirrors.get(view.participant!.id)"
                :picture="picture"
                :subtitles="player.prefs.subtitles"
                :highlighted="player.highlighted === view.participant!.id"
                :hidden="view.hidden"
                @wake="player.wake(view.participant!.id)"
                @unblock="player.send({ type: 'unblock', participantId: view.participant!.id })"
                @focus="player.send({ type: 'focus', participantId: view.participant!.id })"
                @reopen="player.send({ type: 'reopen', participantId: view.participant!.id })"
                @open-page="player.send({ type: 'open-player', participantId: view.participant!.id })"
              />
            </template>
            <template #overlay="{ view, rect }">
              <div
                :key="view.slot.id"
                class="pointer-events-auto absolute flex gap-0.5 rounded-lg border bg-black/70 p-0.5 backdrop-blur-md"
                :style="{ right: `calc(100% - ${rect.x + rect.w - 6}px)`, top: `${rect.y + 6}px` }"
              >
                <Tip :text="isFull(view.slot.rect) ? 'Fills the layout' : 'Expand'">
                  <span class="inline-flex">
                    <Button size="icon-sm" variant="ghost" :disabled="isFull(view.slot.rect)" aria-label="Expand" @click="player.expand(view.slot.id)">
                      <Maximize2 />
                    </Button>
                  </span>
                </Tip>
                <Tip text="Remove slot">
                  <Button size="icon-sm" variant="ghost" aria-label="Remove slot" @click="player.removeSlot(view.slot.id)">
                    <X />
                  </Button>
                </Tip>
              </div>
            </template>
          </LayoutCanvas>
        </div>
        <EditorBar />
      </main>

      <aside class="flex w-70 shrink-0 flex-col">
        <LayoutList />
      </aside>
    </div>
  </div>
</template>
