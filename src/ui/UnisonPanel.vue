<script setup lang="ts">
import type { CandidateView, UiMessage, ViewState } from '@/core/protocol'
import { Loader2, MonitorPlay, PanelRight, Pause, Play, RotateCcw, Square } from '@lucide/vue'
import { computed } from 'vue'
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
import { cn } from '@/lib/utils'
import CurrentTab from './CurrentTab.vue'
import OpenPlayerButton from './OpenPlayerButton.vue'
import Tip from './Tip.vue'
import VideoList from './VideoList.vue'

/** The Unison UI for a given view state; commands are emitted, not sent. */
const props = defineProps<{ mode: 'popup' | 'sidepanel', state: ViewState | null }>()
/** `openPlayer`: in the page of a video (`participantId`) or in a tab of its own. */
const emit = defineEmits<{ send: [message: UiMessage], openSidePanel: [], openPlayer: [participantId?: string] }>()

const state = computed(() => props.state)
const send = (message: UiMessage) => emit('send', message)

const anchor = computed(() => state.value?.participants.find(p => p.role === 'anchor') ?? null)
const followers = computed(() => state.value?.participants.filter(p => p.role === 'follower') ?? [])
const phase = computed(() => state.value?.phase ?? 'paused')
const finished = computed(() => state.value?.finished ?? false)
const tab = computed(() => state.value?.activeTab?.kind === 'candidate'
  ? state.value?.activeTab ?? null
  : null)
/** The active tab holds the Unison Player: nothing to open. */
const inPlayer = computed(() => state.value?.activeTab?.kind === 'player'
  || (!!state.value?.player && state.value.player.tabId === state.value.activeTab?.tabId))
const showAddSlot = computed(() => !followers.value.length || (tab.value && !tab.value?.participantId))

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
</script>

<template>
  <TooltipProvider :delay-duration="700" disable-hoverable-content>
    <div
      :class="
        cn('bg-background text-foreground flex flex-col', props.mode === 'popup' ? 'max-h-[600px] w-[400px]' : 'min-h-screen')
      "
    >
      <header class="flex items-center gap-2 border-b px-4 py-3">
        <div class="flex items-center gap-2">
          <img :src="icon" alt="" class="size-5" draggable="false">
          <span class="font-semibold tracking-tight">Unison</span>
        </div>
        <div v-if="anchor" class="text-muted-foreground ml-1 flex items-center gap-1.5 font-mono text-xs tabular-nums">
          <Loader2 v-if="phase === 'buffering'" class="size-3 animate-spin" />
          <!-- {{ formatTime(state?.timeline) }} -->
        </div>
        <div class="ml-auto flex items-center gap-1">
          <template v-if="anchor">
            <Tip :text="phase !== 'paused' ? 'Pause all' : finished ? 'Play all again' : 'Play all'">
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
            <AlertDialog>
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
          </template>
          <Tip v-else-if="!inPlayer" text="Open Unison Player">
            <Button
              size="icon-sm"
              variant="ghost"
              @click="emit('openPlayer', state?.player?.participantId ?? undefined)"
            >
              <MonitorPlay />
            </Button>
          </Tip>
          <Tip v-if="mode === 'popup'" text="Open in side panel">
            <Button size="icon-sm" variant="ghost" @click="emit('openSidePanel')">
              <PanelRight />
            </Button>
          </Tip>
        </div>
      </header>

      <main v-if="state" class="overflow-y-auto overflow-x-hidden scrollbar-thin">
        <VideoList class="p-4 pb-0" :state="state" @send="send">
          <template #no-anchor>
            <CurrentTab
              :tab="tab"
              :has-anchor="false"
              :hint="!tab ? 'Open a tab with a video to sync other videos with.' : undefined"
              @add="add"
              @highlight="highlight"
            />
          </template>
          <template #add>
            <CurrentTab
              v-if="showAddSlot"
              :tab="tab"
              :has-anchor="true"
              :hint="followers.length === 0 && (!tab || tab.participantId === anchor?.id) ? 'Open a tab with another video to sync it with the main video.' : undefined"
              @add="add"
              @highlight="highlight"
            />
          </template>
        </VideoList>
        <OpenPlayerButton
          v-if="anchor && followers.length && !inPlayer"
          class="p-4 pt-0 mt-5 sticky bottom-0 bg-background z-10
            before:absolute before:bottom-full before:left-0 before:w-full before:h-5 before:bg-linear-to-t before:from-background before:to-transparent"
          :state="state"
          @open="emit('openPlayer', $event)"
        />
      </main>
      <div v-else class="text-muted-foreground flex items-center justify-center gap-2 p-8 text-sm">
        <Loader2 class="size-4 animate-spin" /> Connecting…
      </div>
    </div>
  </TooltipProvider>
</template>
