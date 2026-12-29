<script setup lang="ts">
import { ChevronDown, Save } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useShortcut } from '@/player/composables/useShortcut'
import { AUTO } from '@/player/store/arrangement'
import { usePlayer } from '@/player/store/player'
import Tip from '@/ui/Tip.vue'

/** Save, save as and discard for a layout. A layout that was never saved can only be saved under a name. */
const props = defineProps<{
  id: string
  /** Keep a disabled Save in place while there is nothing to save. */
  always?: boolean
}>()

/** The menu is open: a hover card holding these actions must stay open meanwhile. */
const emit = defineEmits<{ menu: [open: boolean] }>()

const player = usePlayer()
const shortcut = useShortcut()
const pending = computed(() => (props.id === AUTO
  ? null
  : player.library.pending(props.id)))
/** Shortcuts act on the shown layout only. */
const current = computed(() => props.id === player.selected)
</script>

<template>
  <Button v-if="pending === 'new' || id === AUTO" size="sm" @click="player.saveAs(id)">
    <Save />
    Save as…
  </Button>
  <div v-else-if="pending === 'changed' || always" class="flex">
    <Tip text="Save changes" :shortcut="current ? shortcut('layout.save') : undefined">
      <span class="inline-flex">
        <Button size="sm" :disabled="!pending" class="rounded-r-none" @click="player.save(id)">
          <Save />
          Save
        </Button>
      </span>
    </Tip>
    <DropdownMenu @update:open="emit('menu', $event)">
      <DropdownMenuTrigger as-child>
        <Button size="icon-sm" class="border-primary-foreground/25 rounded-l-none" aria-label="More save options">
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" class="w-52">
        <DropdownMenuItem :disabled="!pending" variant="destructive" @select="player.discard(id)">
          Discard changes
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem @select="player.saveAs(id)">
          Save as…
          <DropdownMenuShortcut v-if="current">
            {{ shortcut('layout.saveAs') }}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
