<script setup lang="ts">
import type { CandidateView, UiMessage, ViewState } from '@/core/protocol'
import { Loader2, MonitorPlay, PanelRight, Pause, Play, RotateCcw, Square } from '@lucide/vue'
import { computed } from 'vue'
import { ChromeWebStoreIcon, FirefoxBrowserIcon, GitHubIcon } from 'vue3-simple-icons'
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
import ButtonGroup from '@/components/ui/button-group/ButtonGroup.vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CHROME_WEB_STORE_URL, FIREFOX_ADDONS_URL, GITHUB_RELEASE_URL, GITHUB_URL, VERSION } from '@/lib/constants.ts'
import { cn } from '@/lib/utils'
import Tip from '@/ui/Tip.vue'
import VideoList from '@/ui/videos/VideoList.vue'
import CurrentTab from './CurrentTab.vue'
import OpenPlayerButton from './OpenPlayerButton.vue'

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

const hint = computed(() => {
  if (!anchor.value) {
    if (!tab.value)
      return 'Open a tab with a video to sync other videos with.'

    return null
  }

  if (followers.value.length === 0 && (!tab.value || tab.value.participantId === anchor.value.id))
    return 'Open a tab with another video to sync it with the main video.'

  return null
})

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

      <div class="flex-1 flex flex-col overflow-y-auto overflow-x-hidden scrollbar-thin">
        <main v-if="state" class="-mb-2">
          <VideoList class="p-4" :state="state" @send="send">
            <template #add>
              <CurrentTab
                v-if="(tab && !tab.participantId) || hint"
                :tab="tab"
                :action-label="anchor ? 'Add to sync' : 'Use as main video'"
                :hint="hint"
                @add="add"
                @highlight="highlight"
              />
            </template>
          </VideoList>
          <div
            v-if="anchor && followers.length && !inPlayer"
            class="p-4 pt-0 sticky bottom-0 bg-background z-10
              before:absolute before:bottom-full before:left-0 before:w-full before:h-4 before:pointer-events-none
              before:bg-linear-to-t before:from-background before:to-transparent"
          >
            <OpenPlayerButton
              :state="state"
              @open="emit('openPlayer', $event)"
            />
          </div>
        </main>
        <div v-else class="text-muted-foreground flex items-center justify-center gap-2 p-8 text-sm">
          <Loader2 class="size-4 animate-spin" /> Connecting…
        </div>

        <footer class="relative z-12 px-4 pb-2 mt-auto flex items-center justify-end">
          <Tip text="Chrome Web Store">
            <Button
              as="a"
              :href="CHROME_WEB_STORE_URL"
              target="_blank"
              size="icon-xs"
              variant="ghost"
              class="text-muted-foreground/60"
            >
              <ChromeWebStoreIcon />
            </Button>
          </Tip>
          <Tip v-if="FIREFOX_ADDONS_URL" text="Firefox Add-ons">
            <Button
              as="a"
              :href="FIREFOX_ADDONS_URL"
              target="_blank"
              size="icon-xs"
              variant="ghost"
              class="text-muted-foreground/60"
            >
              <FirefoxBrowserIcon />
            </Button>
          </Tip>
          <ButtonGroup>
            <Tip text="GitHub">
              <Button
                as="a"
                :href="GITHUB_URL"
                target="_blank"
                size="icon-xs"
                variant="ghost"
                class="text-muted-foreground/60"
              >
                <GitHubIcon />
              </Button>
            </Tip>
            <Tip text="Changelog">
              <Button
                as="a"
                :href="GITHUB_RELEASE_URL"
                target="_blank"
                size="xs"
                variant="ghost"
                class="text-muted-foreground/60 font-normal pl-1"
              >
                {{ VERSION }}
              </Button>
            </Tip>
          </ButtonGroup>
        </footer>
      </div>
    </div>
  </TooltipProvider>
</template>
