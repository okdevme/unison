<script setup lang="ts">
import type { ViewState } from '@/core/protocol'
import { ChevronDown, MonitorPlay, Shield, SquareArrowOutUpRight } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import ParticipantCard from '@/ui/videos/ParticipantCard.vue'

/**
 * Opens the Unison Player, or brings the open one to the front. With protected videos in the session it opens in the
 * page of one of them by default (they can't be shown in a tab of their own); the menu opens it in a separate tab.
 * Only connected videos count: the player can't open in a page whose video is gone (tab reloading, closed after a
 * browser restart), so with none connected it opens in a tab of its own.
 */
const props = defineProps<{ state: ViewState }>()
/** `participantId`: open in the page of this video; none: in a tab of its own. */
const emit = defineEmits<{ open: [participantId?: string] }>()

const player = computed(() => props.state.player)
const protectedVideos = computed(() => props.state.participants.filter(p => p.protected && p.status !== 'disconnected'))
/** The player opens in the page of a video (or is open there). */
const embedded = computed(() => player.value
  ? player.value.participantId !== null
  : protectedVideos.value.length > 0)
/** Several pages to open it in: asked first. */
const asks = computed(() => !player.value && protectedVideos.value.length > 1)
const choosing = ref(false)

function open() {
  if (player.value)
    emit('open', player.value.participantId ?? undefined)
  else if (asks.value)
    choosing.value = true
  else emit('open', protectedVideos.value[0]?.id)
}

function choose(participantId: string) {
  choosing.value = false
  emit('open', participantId)
}
</script>

<template>
  <ButtonGroup v-if="protectedVideos.length && player?.participantId !== null" class="w-full" v-bind="$attrs">
    <Button class="flex-1" @click="open">
      <span class="relative">
        <MonitorPlay />
        <Shield
          v-if="embedded"
          class="size-2 fill-current absolute bottom-0 right-0 bg-primary"
        />
      </span>
      Open Unison Player{{ asks ? ' in…' : '' }}
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button class="px-2" size="icon" aria-label="More ways to open">
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem @select="emit('open')">
          <SquareArrowOutUpRight />
          Open in a separate tab
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </ButtonGroup>
  <Button v-else class="w-full" @click="open">
    <Shield v-if="embedded" />
    <MonitorPlay v-else />
    Open Unison Player
  </Button>

  <Dialog v-model:open="choosing">
    <DialogContent class="max-w-[360px] gap-2!">
      <DialogHeader class="text-left!">
        <DialogTitle>Open Unison Player in…</DialogTitle>
        <DialogDescription>
          Protected videos can only be watched in their tab, one at a time.
        </DialogDescription>
      </DialogHeader>
      <div class="space-y-1 min-w-0 -mx-2">
        <button
          v-for="p in protectedVideos"
          :key="p.id"
          type="button"
          class="hover:bg-accent focus-visible:ring-ring/50 w-full rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2"
          @click="choose(p.id)"
        >
          <ParticipantCard mini :participant="p" :active="false" class="min-w-0" />
        </button>
      </div>
    </DialogContent>
  </Dialog>
</template>
