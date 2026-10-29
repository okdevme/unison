<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSceneRect } from '../lib'

/** Right-angle connection below two highlighted controls; no arrows or instructions. */
const props = defineProps<{
  from: () => Element | null | undefined
  to: () => Element | null | undefined
}>()
const root = ref<HTMLElement>()
const from = useSceneRect(() => props.from(), root)
const to = useSceneRect(() => props.to(), root)
const points = computed(() => {
  const a = from.value
  const b = to.value
  if (!a || !b)
    return null
  const ax = a.x + a.w / 2
  const bx = b.x + b.w / 2
  const ay = a.y + a.h + 5
  const by = b.y + b.h + 5
  const rail = Math.max(ay, by) + 48
  return `${ax},${ay} ${ax},${rail} ${bx},${rail} ${bx},${by}`
})
</script>

<template>
  <div ref="root" class="sync-link pointer-events-none absolute inset-0 z-40" aria-hidden="true">
    <svg v-if="points" class="size-full">
      <polyline :points="points" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="8 8" />
    </svg>
  </div>
</template>

<style scoped>
.sync-link {
  color: var(--promo-accent);
}
</style>
