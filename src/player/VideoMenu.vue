<script setup lang="ts">
import type { UiMessage } from '@/core/protocol'
import { Film } from '@lucide/vue'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import Tip from '@/ui/Tip.vue'
import VideoList from '@/ui/VideoList.vue'
import { usePlayer } from './player'

/** The main video in the controls, opening the videos as the Unison popup shows them. */
const emit = defineEmits<{ menu: [open: boolean] }>()

const player = usePlayer()
const open = ref(false)

function toggle(value: boolean) {
  open.value = value
  emit('menu', value)
}

/** The player keeps track of hovers and asks before removing in a dialog of its own. */
function send(message: UiMessage) {
  if (message.type === 'hover')
    player.hover(message.participantId)
  else if (message.type === 'remove')
    void player.remove(message.participantId)
  else player.send(message)
}
</script>

<template>
  <!-- The tooltip wraps the whole popover: a popover trigger inside a tooltip trigger would anchor to the tooltip. -->
  <Tip text="Videos" :disabled="open">
    <span class="inline-flex min-w-0">
      <Popover :open="open" @update:open="toggle">
        <PopoverTrigger as-child>
          <Button variant="ghost" class="h-9 min-w-0 gap-2 px-2.5" aria-label="Videos">
            <img v-if="player.anchor?.favIconUrl" :src="player.anchor.favIconUrl" alt="" class="size-4 shrink-0" draggable="false">
            <Film v-else class="size-4 shrink-0" />
            <span class="max-w-56 truncate">{{ player.anchor?.title || 'Videos' }}</span>
            <span v-if="player.followers.length" class="text-muted-foreground text-xs tabular-nums">+{{ player.followers.length }}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" :side-offset="10" class="max-h-[70vh] w-95 space-y-5 overflow-y-auto p-4">
          <VideoList v-if="player.state" :state="player.state" :confirm-remove="false" @send="send" />
        </PopoverContent>
      </Popover>
    </span>
  </Tip>
</template>
