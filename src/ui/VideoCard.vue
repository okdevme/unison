<script setup lang="ts">
import { Film } from '@lucide/vue'
import { cn } from '@/lib/utils'
import Tip from './Tip.vue'

/** Shared layout of a video in Unison and of a candidate that can be added, so that adding one does not shift it. */
defineProps<{
  name: string
  favIconUrl?: string
  /** Shown as a tooltip on the icon. */
  host?: string
  /** Dashed outline of a video that is not in Unison yet. */
  candidate?: boolean
  /** The video lives in the window's active tab. */
  active?: boolean
  /** The video is hovered here or in another Unison UI. */
  highlighted?: boolean
  /** See-through background, for cards shown over videos. */
  translucent?: boolean
  actionsAlign: 'top' | 'center'
}>()
</script>

<template>
  <div
    :class="cn(
      'rounded-lg border p-3 transition-colors',
      candidate ? 'hover:border-primary/50 border-dashed' : translucent ? 'bg-background/60 backdrop-blur-md' : 'bg-card shadow-xs',
      active && 'border-primary/40',
      highlighted && 'border-primary ring-primary/30 ring-2',
    )"
  >
    <div class="flex items-start gap-2.5">
      <Tip :text="host ?? ''" :disabled="!host">
        <div class="bg-muted mt-0.5 flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md">
          <img v-if="favIconUrl" :src="favIconUrl" alt="" class="size-4" draggable="false">
          <Film v-else class="text-muted-foreground size-4" />
        </div>
      </Tip>
      <div class="min-w-0 flex-1">
        <Tip :text="name" truncated>
          <div class="truncate text-sm leading-tight font-medium">
            {{ name }}
          </div>
        </Tip>
        <div class="text-muted-foreground mt-1 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <slot name="meta" />
        </div>
      </div>
      <div class="flex shrink-0" :class="actionsAlign === 'center' ? 'self-center' : '-mr-1 -mt-1'">
        <slot name="actions" />
      </div>
    </div>
    <slot />
  </div>
</template>
