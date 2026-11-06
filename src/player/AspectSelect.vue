<script setup lang="ts">
import type { Aspect } from '@/core/layout'
import { Check, Ratio } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ASPECT_PRESETS, aspectLabel, sameAspect } from '@/core/layout'
import Tip from '@/ui/Tip.vue'
import { usePlayer } from './player'

/** Shape of the layout canvas: popular ratios, the screen's, or any. */
const player = usePlayer()
const current = computed(() => player.layout.aspect)
const isPreset = computed(() => ASPECT_PRESETS.some(p => sameAspect(p, current.value)))
const isScreen = computed(() => sameAspect(player.screenAspect, current.value))

async function custom() {
  const aspect = await player.dialogs.askAspect(current.value)
  if (aspect)
    player.setAspect(aspect)
}

function pick(aspect: Aspect) {
  if (!sameAspect(aspect, current.value))
    player.setAspect(aspect)
}
</script>

<template>
  <!-- The tooltip wraps the whole menu: a menu trigger inside a tooltip trigger would anchor to the tooltip. -->
  <Tip :text="player.isAuto ? 'Auto takes the shape of the window' : 'Aspect ratio'" :hint="player.isAuto ? 'Picking a ratio starts a new layout' : undefined">
    <span class="inline-flex">
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="sm" class="font-mono tabular-nums" aria-label="Aspect ratio">
            <Ratio />
            {{ aspectLabel(current) }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-52">
          <DropdownMenuLabel class="text-muted-foreground text-xs font-medium">
            Aspect ratio
          </DropdownMenuLabel>
          <DropdownMenuItem @select="pick(player.screenAspect)">
            <span class="flex-1">Screen</span>
            <span class="text-muted-foreground font-mono text-xs">{{ aspectLabel(player.screenAspect) }}</span>
            <Check :class="isScreen ? 'text-foreground!' : 'invisible'" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem v-for="p in ASPECT_PRESETS" :key="aspectLabel(p)" @select="pick(p)">
            <span class="flex-1 font-mono">{{ aspectLabel(p) }}</span>
            <Check :class="sameAspect(p, current) ? 'text-foreground!' : 'invisible'" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem @select="custom">
            <span class="flex-1">Custom…</span>
            <span v-if="!isPreset && !isScreen" class="text-muted-foreground font-mono text-xs">{{ aspectLabel(current) }}</span>
            <Check :class="!isPreset && !isScreen ? 'text-foreground!' : 'invisible'" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  </Tip>
</template>
