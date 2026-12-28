<script setup lang="ts">
import { Check, Eye, EyeOff, PencilRuler } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { aspectLabel } from '@/core/layout/geometry'
import { cn } from '@/lib/utils'
import { useShortcut } from '@/player/composables/useShortcut'
import LayoutPreview from '@/player/layouts/LayoutPreview.vue'
import PendingHover from '@/player/layouts/PendingHover.vue'
import SlotList from '@/player/layouts/SlotList.vue'
import { AUTO } from '@/player/store/arrangement'
import { usePlayer } from '@/player/store/player'
import PlayToggle from '@/ui/actions/PlayToggle.vue'
import Tip from '@/ui/Tip.vue'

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
  player.slotsShown = value
  emit('menu', value)
}
</script>

<template>
  <div class="flex items-center">
    <!--
      The popover is anchored outside the hover card: a trigger inside the card's trigger would anchor to the card, and
      the card comes and goes with unsaved changes, which must not reopen the popover.
    -->
    <Popover :open="open" modal @update:open="toggle">
      <PopoverAnchor as-child>
        <span class="inline-flex">
          <PendingHover :id="player.selected" :disabled="open" tooltip="Layouts">
            <span class="inline-flex">
              <PopoverTrigger as-child>
                <Button variant="ghost" class="h-9 gap-2 rounded-r-none px-2.5" aria-label="Layout">
                  <LayoutPreview :layout="player.layout" :width="22" :height="14" />
                  <span class="max-w-44 truncate" :class="player.pending && 'pr-0.5 italic'">{{ player.layout.name }}</span>
                  <span v-if="player.pending" class="bg-warning size-1.5 shrink-0 rounded-full" />
                </Button>
              </PopoverTrigger>
            </span>
          </PendingHover>
        </span>
      </PopoverAnchor>
      <PopoverContent side="top" :collision-padding="10" class="flex w-auto max-w-[calc(100vw-2rem)] p-0 overflow-hidden">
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
                Best-fit side-by-side
              </div>
            </div>
            <Check v-if="player.isAuto" class="size-4 shrink-0" />
            <span v-else class="text-muted-foreground text-xs tracking-widest">{{ shortcut('layout.auto') }}</span>
          </button>
          <template v-if="layouts.length">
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
          </template>
        </div>
        <div class="flex max-h-[60vh] w-80 flex-col overflow-y-auto overflow-x-hidden scrollbar-thin border-l p-1">
          <div class="text-muted-foreground truncate px-2 py-1.5 text-xs font-medium shrink-0">
            Slots
          </div>
          <SlotList class="px-1 pb-1" dim-inactive>
            <template #video-actions="{ row }">
              <PlayToggle
                size="icon-xs"
                :participant="row.participant!"
                @toggle="player.send({ type: 'toggle', participantId: row.participant!.id })"
                @pause="player.send({ type: 'set-paused', participantId: row.participant!.id, paused: $event })"
              />
              <Tip :text="row.hidden ? 'Unhide' : 'Hide'">
                <Button size="icon-xs" variant="ghost" :aria-label="row.hidden ? 'Unhide' : 'Hide'" @click="player.toggleHidden(row.participant!.id)">
                  <EyeOff v-if="row.hidden" class="size-4" />
                  <Eye v-else class="size-4" />
                </Button>
              </Tip>
            </template>
          </SlotList>
        </div>
      </PopoverContent>
    </Popover>
    <Tip text="Edit layouts" :shortcut="shortcut('layout.edit')">
      <Button variant="ghost" size="icon" class="rounded-l-none" aria-label="Edit layouts" @click="player.mode = 'edit'">
        <PencilRuler />
      </Button>
    </Tip>
  </div>
</template>
