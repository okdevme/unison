<script setup lang="ts">
import type { TooltipContentProps } from 'reka-ui'
import { ref } from 'vue'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export interface TipProps {
  text?: string
  /** Never show the tooltip. */
  disabled?: boolean
  /** Secondary line below the text. */
  hint?: string
  /** Keyboard shortcut of the action, already formatted for display. */
  shortcut?: string
  side?: TooltipContentProps['side']
  /** Only show the tooltip when the trigger's text is cut off by `truncate`. */
  truncated?: boolean
}

const props = defineProps<TipProps>()

defineSlots<{
  default?: () => any
  text?: () => any
}>()

const open = ref(false)
const trigger = ref<InstanceType<typeof TooltipTrigger>>()

function update(value: boolean) {
  if (value && props.disabled)
    return
  if (value && props.truncated) {
    const el = trigger.value?.$el as HTMLElement | undefined
    if (!el || el.scrollWidth <= el.clientWidth)
      return
  }
  open.value = value
}
</script>

<template>
  <!-- Menus and popovers focus their first control on open: only keyboard focus shows its tooltip. -->
  <Tooltip :open="open" ignore-non-keyboard-focus @update:open="update">
    <TooltipTrigger ref="trigger" as-child>
      <slot />
    </TooltipTrigger>
    <TooltipContent :side="side" class="max-w-64 break-words">
      <div class="flex items-center gap-2">
        <span><slot name="text">{{ text }}</slot></span>
        <Kbd v-if="shortcut">
          {{ shortcut }}
        </Kbd>
      </div>
      <div v-if="hint" class="text-background/70 mt-0.5 text-[11px]">
        {{ hint }}
      </div>
    </TooltipContent>
  </Tooltip>
</template>
