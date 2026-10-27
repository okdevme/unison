<script setup lang="ts">
import type { TooltipContentProps } from 'reka-ui'
import { ref } from 'vue'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const props = defineProps<{
  text: string
  /** Never show the tooltip. */
  disabled?: boolean
  /** Secondary line below the text. */
  hint?: string
  side?: TooltipContentProps['side']
  /** Only show the tooltip when the trigger's text is cut off by `truncate`. */
  truncated?: boolean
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
  <Tooltip :open="open" @update:open="update">
    <TooltipTrigger ref="trigger" as-child>
      <slot />
    </TooltipTrigger>
    <TooltipContent :side="side" class="max-w-64 break-words">
      <div>{{ text }}</div>
      <div v-if="hint" class="text-background/70 mt-0.5 text-[11px]">
        {{ hint }}
      </div>
    </TooltipContent>
  </Tooltip>
</template>
