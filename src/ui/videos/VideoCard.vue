<script setup lang="ts">
import { Crown, Film, Shield } from '@lucide/vue'
import { cn } from '@/lib/utils'
import Tip from '@/ui/Tip.vue'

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
  /** The main video, marked with a crown. */
  main?: boolean
  /** A protected (DRM) video, marked with a shield: `embedded` while the Unison Player is open in its page. */
  shield?: 'protected' | 'embedded' | null
  /** Only the icon, the name and the actions, in one row and without a frame of its own. */
  mini?: boolean
  actionsAlign: 'top' | 'center'
}>()
</script>

<template>
  <div
    :class="mini ? undefined : cn(
      'rounded-lg border p-3 transition-colors',
      candidate ? 'hover:border-primary/50 border-dashed' : translucent ? 'bg-background/60 backdrop-blur-md' : 'bg-card shadow-xs',
      active && 'border-primary/40',
      highlighted && 'border-primary ring-primary/30 ring-2',
    )"
  >
    <div :class="cn('flex', mini ? 'items-center gap-1' : 'items-start gap-2.5')">
      <slot name="handle" />
      <Tip :text="host ?? ''" :disabled="!host">
        <div
          :class="cn('bg-input/30 flex shrink-0 items-center justify-center overflow-hidden rounded-md', mini ? 'size-6 bg-transparent' : 'mt-0.5 size-7')"
        >
          <img v-if="favIconUrl" :src="favIconUrl" alt="" class="size-4" draggable="false">
          <Film v-else class="text-muted-foreground size-4" />
        </div>
      </Tip>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <Tip :text="name" truncated>
            <div class="min-w-0 truncate text-sm leading-tight font-medium">
              {{ name }}
            </div>
          </Tip>
          <Tip v-if="main" text="Main video">
            <Crown class="size-3.5 shrink-0 fill-amber-400 text-amber-400" aria-label="Main video" />
          </Tip>
          <Tip v-if="shield != null" text="Protected video">
            <Shield
              class="size-3.5 shrink-0"
              :class="cn(
                shield === 'embedded' && 'fill-green-500 text-green-500',
                shield === 'protected' && 'fill-red-500 text-red-500',
              )"
              aria-label="Protected video"
            />
          </Tip>
        </div>
        <div v-if="!mini" class="text-muted-foreground mt-1 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <slot name="meta" />
        </div>
      </div>
      <div class="flex shrink-0" :class="mini || actionsAlign === 'center' ? 'self-center' : '-mr-1 -mt-1'">
        <slot name="actions" />
      </div>
    </div>
    <slot />
  </div>
</template>
