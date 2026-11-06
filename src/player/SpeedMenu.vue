<script setup lang="ts">
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import Tip from '@/ui/Tip.vue'
import { SPEEDS, usePlayer } from './player'
import { useShortcut } from './useShortcut'

const emit = defineEmits<{ menu: [open: boolean] }>()

const player = usePlayer()
const shortcut = useShortcut()
const label = (rate: number) => `${Number(rate.toFixed(2))}×`

const open = ref(false)
function toggle(value: boolean) {
  open.value = value
  emit('menu', value)
}
</script>

<template>
  <!-- The tooltip wraps the whole menu: a menu trigger inside a tooltip trigger would anchor to the tooltip. -->
  <Tip text="Playback speed" :shortcut="`${shortcut('playback.slower')} ${shortcut('playback.faster')}`" :disabled="open">
    <span class="inline-flex">
      <DropdownMenu :open="open" @update:open="toggle">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" class="h-9 min-w-12 px-2 font-mono tabular-nums" :disabled="!player.anchor" aria-label="Playback speed">
            {{ label(player.rate) }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" :side-offset="10" class="w-36">
          <DropdownMenuLabel class="text-muted-foreground text-xs font-medium">
            Speed
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup :model-value="String(player.rate)" @update:model-value="player.setRate(Number($event))">
            <DropdownMenuRadioItem v-for="s in SPEEDS" :key="s" :value="String(s)">
              {{ s === 1 ? 'Normal' : label(s) }}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  </Tip>
</template>
