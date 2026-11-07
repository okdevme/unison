<script setup lang="ts">
import { Check, PencilRuler } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { aspectLabel } from '@/core/layout'
import { cn } from '@/lib/utils'
import Tip from '@/ui/Tip.vue'
import LayoutPreview from './LayoutPreview.vue'
import PendingHover from './PendingHover.vue'
import { AUTO, usePlayer } from './player'
import SlotList from './SlotList.vue'
import { useShortcut } from './useShortcut'

/** The shown layout, a popover to pick another one and arrange its slots, and the way into the editor. */
const emit = defineEmits<{ menu: [open: boolean] }>()

const player = usePlayer()
const shortcut = useShortcut()
const open = ref(false)
const layouts = computed(() => player.library.entries.map(e => ({
  id: e.id,
  data: player.library.data(e.id)!,
  pending: player.library.pending(e.id),
})))

const item = 'hover:bg-accent focus-visible:bg-accent flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden'

function toggle(value: boolean) {
  open.value = value
  emit('menu', value)
}
</script>

<template>
  <div class="flex items-center">
    <!-- The hover card wraps the whole popover: a popover trigger inside its trigger would anchor to the card. -->
    <PendingHover :id="player.selected" :disabled="open" tooltip="Layouts">
      <span class="inline-flex">
        <Popover :open="open" @update:open="toggle">
          <PopoverTrigger as-child>
            <Button variant="ghost" class="h-9 gap-2 rounded-r-none px-2.5" aria-label="Layout">
              <LayoutPreview :layout="player.layout" :width="22" :height="14" />
              <span class="max-w-44 truncate" :class="player.pending && 'pr-0.5 italic'">{{ player.layout.name }}</span>
              <span v-if="player.pending" class="bg-warning size-1.5 shrink-0 rounded-full" />
            </Button>
          </PopoverTrigger>
          <PopoverContent side="top" align="end" :side-offset="10" class="flex w-auto max-w-[calc(100vw-2rem)] p-0 overflow-hidden">
            <div class="flex max-h-[60vh] w-80 flex-col overflow-y-auto scrollbar-thin p-1">
              <div class="text-muted-foreground px-2 py-1.5 text-xs font-medium shrink-0">
                Layouts
              </div>
              <button type="button" :class="item" @click="player.select(AUTO)">
                <LayoutPreview :layout="player.auto" :width="56" :height="34" />
                <div class="min-w-0 flex-1">
                  <div class="truncate font-medium">
                    Auto
                  </div>
                  <div class="text-muted-foreground text-xs">
                    Fits the videos to the window
                  </div>
                </div>
                <Check v-if="player.isAuto" class="size-4 shrink-0" />
                <span v-else class="text-muted-foreground text-xs tracking-widest">{{ shortcut('layout.auto') }}</span>
              </button>
              <Separator class="my-1" />
              <button
                v-for="layout in layouts"
                :key="layout.id"
                type="button"
                :class="item"
                @click="player.select(layout.id)"
              >
                <LayoutPreview :layout="layout.data" :width="56" :height="34" />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span :class="cn('truncate font-medium', layout.pending && 'pr-0.5 italic')">{{ layout.data.name }}</span>
                    <span v-if="layout.pending" class="bg-warning size-1.5 shrink-0 rounded-full" />
                  </div>
                  <div class="text-muted-foreground text-xs">
                    {{ aspectLabel(layout.data.aspect) }} · {{ layout.data.slots.length }} {{ layout.data.slots.length === 1 ? 'slot' : 'slots' }}
                  </div>
                </div>
                <Check v-if="layout.id === player.selected" class="size-4 shrink-0" />
              </button>
              <p v-if="!layouts.length" class="text-muted-foreground px-2 pt-1 pb-2 text-xs leading-relaxed">
                Drag or resize a video to start your own layout, or open the editor.
              </p>
            </div>
            <div class="flex max-h-[60vh] w-80 flex-col overflow-y-auto overflow-x-hidden scrollbar-thin border-l p-1">
              <div class="text-muted-foreground truncate px-2 py-1.5 text-xs font-medium shrink-0">
                Slots of {{ player.layout.name }}
              </div>
              <SlotList class="px-1 pb-1" />
            </div>
          </PopoverContent>
        </Popover>
      </span>
    </PendingHover>
    <Tip text="Edit layouts" :shortcut="shortcut('layout.edit')">
      <Button variant="ghost" size="icon" class="rounded-l-none" aria-label="Edit layouts" @click="player.mode = 'edit'">
        <PencilRuler />
      </Button>
    </Tip>
  </div>
</template>
