<script setup lang="ts">
import type { TipProps } from '@/ui/Tip.vue'
import { computed, ref } from 'vue'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import Tip from '@/ui/Tip.vue'
import { AUTO, usePlayer } from './player'
import SaveActions from './SaveActions.vue'

/** Hovering what shows an unsaved layout tells what is unsaved and offers to save it. */
const props = defineProps<{
  id: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** E.g. while a menu opened from the same element is open. */
  disabled?: boolean
  tooltip?: string | TipProps
}>()

const player = usePlayer()
const pending = computed(() => (props.id === AUTO
  ? null
  : player.library.pending(props.id)))
const name = computed(() => player.library.data(props.id)?.name ?? '')
const open = ref(false)
const menu = ref(false)
</script>

<template>
  <HoverCard
    v-if="pending"
    :open="(open || menu) && !disabled"
    :open-delay="250"
    :close-delay="150"
    @update:open="open = $event"
  >
    <HoverCardTrigger as-child>
      <slot />
    </HoverCardTrigger>
    <HoverCardContent :side="side ?? 'top'" class="w-72 p-3">
      <p class="text-sm font-medium">
        {{ pending === 'new' ? 'Unsaved layout' : 'Unsaved changes' }}
      </p>
      <p class="text-muted-foreground mt-1 text-xs leading-relaxed">
        <template v-if="pending === 'new'">
          “{{ name }}” isn’t saved yet. Save it to pick it again later.
        </template>
        <template v-else>
          “{{ name }}” has changes that aren’t saved.
        </template>
      </p>
      <div class="mt-3 flex justify-end">
        <SaveActions :id="id" @menu="menu = $event" />
      </div>
    </HoverCardContent>
  </HoverCard>
  <Tip
    v-else-if="tooltip"
    :disabled="disabled"
    v-bind="typeof tooltip === 'string' ? { text: tooltip } : tooltip"
  >
    <slot />
  </Tip>
  <slot v-else />
</template>
