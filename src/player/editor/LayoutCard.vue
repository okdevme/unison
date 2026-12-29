<script setup lang="ts">
import { Copy, EllipsisVertical, PenLine, Trash2 } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { aspectLabel } from '@/core/layout/geometry'
import { cn } from '@/lib/utils'
import { useShortcut } from '@/player/composables/useShortcut'
import LayoutPreview from '@/player/layouts/LayoutPreview.vue'
import PendingHover from '@/player/layouts/PendingHover.vue'
import { AUTO } from '@/player/store/arrangement'
import { usePlayer } from '@/player/store/player'

/** A layout in the editor's list: its picture, name and shape. Clicking shows it. */
const props = defineProps<{ id: string }>()

const player = usePlayer()
const shortcut = useShortcut()
const auto = computed(() => props.id === AUTO)
const data = computed(() => (auto.value
  ? player.auto
  : player.library.data(props.id)!))
const pending = computed(() => (auto.value
  ? null
  : player.library.pending(props.id)))
const selected = computed(() => (auto.value
  ? player.isAuto
  : player.selected === props.id))
</script>

<template>
  <div
    :class="cn(
      'group bg-card/40 hover:bg-primary/5 relative rounded-lg border transition-colors',
      selected && 'border-primary bg-primary/10 hover:bg-primary/15',
    )"
  >
    <button
      type="button"
      class="focus-visible:ring-ring/50 block w-full cursor-pointer rounded-xl p-2 text-left outline-none focus-visible:ring-3"
      data-drag
      :aria-pressed="selected"
      @click="player.select(id)"
    >
      <LayoutPreview :layout="data" :width="240" :height="135" numbered class="mx-auto" />
      <span class="mt-2 flex h-6 items-center gap-2 px-1">
        <PendingHover :id="id" side="left">
          <span class="flex min-w-0 flex-1 items-center gap-1.5">
            <span :class="cn('truncate text-sm font-medium', pending && 'pr-0.5 italic')">{{ data.name }}</span>
            <span v-if="pending" class="bg-warning size-1.5 shrink-0 rounded-full" />
          </span>
        </PendingHover>
        <span class="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
          {{ auto ? 'Best-fit side-by-side' : aspectLabel(data.aspect) }}
        </span>
        <span v-if="auto" class="text-muted-foreground border-border rounded border px-1 text-[10px] leading-4 font-medium">
          {{ shortcut('layout.auto') }}
        </span>
        <DropdownMenu v-else>
          <DropdownMenuTrigger as-child>
            <Button size="icon-xs" variant="ghost" class="-mr-1" aria-label="Layout actions" @click.stop>
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-44">
            <DropdownMenuItem @select="player.rename(id)">
              <PenLine />
              Rename…
            </DropdownMenuItem>
            <DropdownMenuItem @select="player.duplicate(id)">
              <Copy />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" @select="player.removeLayout(id)">
              <Trash2 />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </button>
  </div>
</template>
