<script setup lang="ts">
import { Check, PencilRuler } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { aspectLabel } from '@/core/layout'
import { cn } from '@/lib/utils'
import Tip from '@/ui/Tip.vue'
import LayoutPreview from './LayoutPreview.vue'
import PendingHover from './PendingHover.vue'
import { AUTO, usePlayer } from './player'
import { useShortcut } from './useShortcut'

/** The shown layout, a menu to pick another one and the way into the editor. */
const emit = defineEmits<{ menu: [open: boolean] }>()

const player = usePlayer()
const shortcut = useShortcut()
const open = ref(false)
const layouts = computed(() => player.library.entries.map(e => ({
  id: e.id,
  data: player.library.data(e.id)!,
  pending: player.library.pending(e.id),
})))

function toggle(value: boolean) {
  open.value = value
  emit('menu', value)
}
</script>

<template>
  <div class="flex items-center">
    <!-- The hover card wraps the whole menu: a menu trigger inside its trigger would anchor to the card. -->
    <PendingHover :id="player.selected" :disabled="open" tooltip="Layouts">
      <span class="inline-flex">
        <DropdownMenu :open="open" @update:open="toggle">
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" class="h-9 gap-2 rounded-r-none px-2.5" aria-label="Layout">
              <LayoutPreview :layout="player.layout" :width="22" :height="14" />
              <span class="max-w-44 truncate" :class="player.pending && 'pr-0.5 italic'">{{ player.layout.name }}</span>
              <span v-if="player.pending" class="bg-warning size-1.5 shrink-0 rounded-full" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" :side-offset="10" class="w-80">
            <DropdownMenuLabel class="text-muted-foreground text-xs font-medium">
              Layouts
            </DropdownMenuLabel>
            <DropdownMenuItem class="gap-3" @select="player.select(AUTO)">
              <LayoutPreview :layout="player.auto" :width="56" :height="34" />
              <div class="min-w-0 flex-1">
                <div class="truncate font-medium">
                  Auto
                </div>
                <div class="text-muted-foreground text-xs">
                  Fits the videos to the window
                </div>
              </div>
              <Check v-if="player.isAuto" class="text-foreground!" />
              <DropdownMenuShortcut v-else>
                {{ shortcut('layout.auto') }}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              v-for="item in layouts"
              :key="item.id"
              class="gap-3"
              @select="player.select(item.id)"
            >
              <LayoutPreview :layout="item.data" :width="56" :height="34" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span :class="cn('truncate font-medium', item.pending && 'pr-0.5 italic')">{{ item.data.name }}</span>
                  <span v-if="item.pending" class="bg-warning size-1.5 shrink-0 rounded-full" />
                </div>
                <div class="text-muted-foreground text-xs">
                  {{ aspectLabel(item.data.aspect) }} · {{ item.data.slots.length }} {{ item.data.slots.length === 1 ? 'slot' : 'slots' }}
                </div>
              </div>
              <Check v-if="item.id === player.selected" class="text-foreground!" />
            </DropdownMenuItem>
            <p v-if="!layouts.length" class="text-muted-foreground px-2 pt-1 pb-2 text-xs leading-relaxed">
              Drag or resize a video to start your own layout, or open the editor.
            </p>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </PendingHover>
    <Tip text="Edit layouts" :shortcut="shortcut('layout.edit')">
      <Button variant="ghost" size="icon" class="rounded-l-none" aria-label="Edit layouts" @click="player.mode = 'edit'">
        <PencilRuler />
      </Button>
    </Tip>
  </div>
</template>
