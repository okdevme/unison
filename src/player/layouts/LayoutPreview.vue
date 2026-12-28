<script setup lang="ts">
import type { LayoutData, Slot } from '@/core/layout/types'
import { computed } from 'vue'
import { fit, ratio } from '@/core/layout/geometry'

/** Schematic picture of a layout: its canvas shape with the slots in stacking order. */
const props = defineProps<{
  layout: LayoutData
  width: number
  height: number
  /** Show slot numbers. */
  numbered?: boolean
}>()

const box = computed(() => fit({ w: props.width, h: props.height }, ratio(props.layout.aspect)))

function slotStyle(s: Slot) {
  return {
    left: `${s.rect.x * 100}%`,
    top: `${s.rect.y * 100}%`,
    width: `${s.rect.w * 100}%`,
    height: `${s.rect.h * 100}%`,
  }
}
</script>

<template>
  <div class="relative shrink-0" :style="{ width: `${width}px`, height: `${height}px` }">
    <div
      class="border-foreground/30 bg-foreground/5 absolute overflow-hidden rounded-[3px] border"
      :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }"
    >
      <div
        v-for="(s, i) in layout.slots"
        :key="s.id"
        class="border-foreground/60 bg-foreground/25 absolute flex items-center justify-center rounded-[2px] border"
        :style="slotStyle(s)"
      >
        <span v-if="numbered" class="text-foreground/80 text-[10px] leading-none font-medium tabular-nums">{{ i + 1 }}</span>
      </div>
    </div>
  </div>
</template>
