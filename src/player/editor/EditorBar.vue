<script setup lang="ts">
import { Copy, EllipsisVertical, Redo2, Trash2, Undo2 } from '@lucide/vue'
import { ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useShortcut } from '@/player/composables/useShortcut'
import PendingHover from '@/player/layouts/PendingHover.vue'
import SaveActions from '@/player/layouts/SaveActions.vue'
import { usePlayer } from '@/player/store/player'
import Tip from '@/ui/Tip.vue'
import AspectSelect from './AspectSelect.vue'

/** Name, shape and history of the layout in the editor, and saving it. */
const player = usePlayer()
const shortcut = useShortcut()
const title = ref(player.layout.name)
const editing = ref(false)

watch(() => player.layout.name, (name) => {
  if (!editing.value)
    title.value = name
})

function commit() {
  editing.value = false
  if (title.value.trim())
    player.setName(title.value)
  title.value = player.layout.name
}

function revert(e: KeyboardEvent) {
  editing.value = false
  title.value = player.layout.name
  const input = e.target as HTMLInputElement
  input.blur()
}
</script>

<template>
  <div class="flex justify-between items-center gap-2">
    <PendingHover :id="player.selected" side="top">
      <div class="flex min-w-0 items-center gap-2">
        <Input
          v-model="title"
          aria-label="Layout name"
          class="hover:border-input h-9 w-auto max-w-96 border-transparent bg-transparent! px-2 text-lg font-semibold shadow-none [field-sizing:content]"
          :class="player.pending && 'italic'"
          @focus="editing = true"
          @blur="commit"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
          @keydown.esc.stop="revert"
        />
        <span v-if="player.pending" class="bg-warning size-2 shrink-0 rounded-full" />
      </div>
    </PendingHover>

    <div class="ml-auto flex items-center gap-2">
      <AspectSelect />
      <div class="flex">
        <Tip text="Undo" :shortcut="shortcut('layout.undo')">
          <span class="inline-flex">
            <Button variant="outline" size="icon-sm" class="rounded-r-none" :disabled="!player.canUndo" aria-label="Undo" @click="player.undo()">
              <Undo2 />
            </Button>
          </span>
        </Tip>
        <Tip text="Redo" :shortcut="shortcut('layout.redo')">
          <span class="inline-flex">
            <Button variant="outline" size="icon-sm" class="-ml-px rounded-l-none" :disabled="!player.canRedo" aria-label="Redo" @click="player.redo()">
              <Redo2 />
            </Button>
          </span>
        </Tip>
      </div>
      <SaveActions :id="player.selected" always />
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" aria-label="More layout actions">
            <EllipsisVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-44">
          <DropdownMenuItem :disabled="player.isAuto" @select="player.duplicate()">
            <Copy />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem :disabled="player.isAuto" variant="destructive" @select="player.removeLayout()">
            <Trash2 />
            Delete…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
</template>
