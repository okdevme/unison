<script setup lang="ts">
import type { CandidateView } from '@/core/protocol'
import { Loader2, PanelRight, Pause, Play, RotateCcw, Square } from '@lucide/vue'
import { usePreferredDark } from '@vueuse/core'
import { computed, watchEffect } from 'vue'
import { browser } from 'wxt/browser'
import icon from '@/assets/icon.svg'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import CurrentTab from './CurrentTab.vue'
import ParticipantCard from './ParticipantCard.vue'
import Tip from './Tip.vue'
import { useUnison } from './useUnison'

const props = defineProps<{ mode: 'popup' | 'sidepanel' }>()

const dark = usePreferredDark()
watchEffect(() => document.documentElement.classList.toggle('dark', dark.value))
const { state, send, windowId } = useUnison()

const anchor = computed(() => state.value?.participants.find(p => p.role === 'anchor') ?? null)
const followers = computed(() => state.value?.participants.filter(p => p.role === 'follower') ?? [])
const phase = computed(() => state.value?.phase ?? 'paused')
const finished = computed(() => state.value?.finished ?? false)
/** Hide the add slot once videos are synced and this tab has nothing left to add. */
const showAddSlot = computed(() => !followers.value.length || !state.value?.activeTab?.participantId)

function add(c: CandidateView) {
  send({
    type: 'add',
    tabId: c.tabId,
    frameId: c.frameId,
    candidateId: c.candidateId,
  })
}

function highlight(c: CandidateView | null) {
  if (c) {
    send({
      type: 'highlight',
      tabId: c.tabId,
      frameId: c.frameId,
      candidateId: c.candidateId,
    })
  }
  // The background clears whichever frame it highlighted; tab/frame are ignored.
  else {
    send({
      type: 'highlight',
      tabId: -1,
      frameId: 0,
      candidateId: null,
    })
  }
}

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
</script>

<template>
  <TooltipProvider :delay-duration="700">
    <div
      :class="
        cn('bg-background text-foreground flex flex-col', props.mode === 'popup' ? 'max-h-[600px] w-[380px]' : 'min-h-screen')
      "
    >
      <header class="flex items-center gap-2 border-b px-4 py-3">
        <div class="flex items-center gap-2">
          <img :src="icon" alt="" class="size-5" draggable="false">
          <span class="font-semibold tracking-tight">Unison</span>
        </div>
        <div v-if="anchor" class="text-muted-foreground ml-1 flex items-center gap-1.5 font-mono text-xs tabular-nums">
          <Loader2 v-if="phase === 'buffering'" class="size-3 animate-spin" />
          {{ formatTime(state?.timeline) }}
        </div>
        <div class="ml-auto flex items-center gap-1">
          <Tip v-if="anchor" :text="phase !== 'paused' ? 'Pause all' : finished ? 'Play all again' : 'Play all'">
            <Button
              size="icon-sm"
              variant="ghost"
              @click="send({ type: phase === 'paused' ? 'play' : 'pause' })"
            >
              <Pause v-if="phase !== 'paused'" />
              <RotateCcw v-else-if="finished" />
              <Play v-else />
            </Button>
          </Tip>
          <AlertDialog v-if="anchor">
            <Tip text="Stop syncing">
              <AlertDialogTrigger as-child>
                <Button size="icon-sm" variant="ghost">
                  <Square />
                </Button>
              </AlertDialogTrigger>
            </Tip>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Stop syncing?</AlertDialogTitle>
                <AlertDialogDescription>All videos will be removed from Unison.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction @click="send({ type: 'reset' })">
                  Remove all
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Tip v-if="mode === 'popup'" text="Open in side panel">
            <Button size="icon-sm" variant="ghost" @click="openSidePanel">
              <PanelRight />
            </Button>
          </Tip>
        </div>
      </header>

      <main v-if="state" class="flex-1 space-y-5 overflow-y-auto p-4">
        <section class="space-y-2">
          <h2 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            Main video
          </h2>
          <ParticipantCard
            v-if="anchor"
            :participant="anchor"
            :anchor-connected="anchor.status !== 'disconnected'"
            :followers="followers.length"
            :active="state.activeTab?.participantId === anchor.id"
            @remove="send({ type: 'remove', participantId: anchor.id })"
            @focus="send({ type: 'focus', participantId: anchor.id })"
            @reopen="send({ type: 'reopen', participantId: anchor.id })"
          />
          <CurrentTab
            v-else
            :tab="state.activeTab"
            :has-anchor="false"
            hint="Open a tab with a video to sync other videos with."
            @add="add"
            @highlight="highlight"
          />
        </section>

        <section v-if="anchor" class="space-y-2">
          <h2 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            Synced videos
          </h2>
          <ParticipantCard
            v-for="f in followers"
            :key="f.id"
            :participant="f"
            :anchor-connected="anchor.status !== 'disconnected'"
            :followers="0"
            :active="state.activeTab?.participantId === f.id"
            @remove="send({ type: 'remove', participantId: f.id })"
            @focus="send({ type: 'focus', participantId: f.id })"
            @reopen="send({ type: 'reopen', participantId: f.id })"
            @set-offset="send({ type: 'set-offset', participantId: f.id, offset: $event })"
            @clear-offset="send({ type: 'clear-offset', participantId: f.id })"
            @nudge="send({ type: 'nudge', participantId: f.id, delta: $event })"
            @capture="send({ type: 'capture-offset', participantId: f.id })"
          />
          <CurrentTab
            v-if="showAddSlot"
            :tab="state.activeTab"
            :has-anchor="true"
            hint="Open a tab with another video to sync it with the main video."
            @add="add"
            @highlight="highlight"
          />
        </section>
      </main>
      <div v-else class="text-muted-foreground flex items-center justify-center gap-2 p-8 text-sm">
        <Loader2 class="size-4 animate-spin" /> Connecting…
      </div>
    </div>
  </TooltipProvider>
</template>

<style>
body {
  user-select: none;
}
</style>
