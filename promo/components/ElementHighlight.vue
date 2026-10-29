<script setup lang="ts">
import { ref } from 'vue'
import { useSceneRect } from '../lib'

/** Highlight a real control, optionally with the same cursor used in the store screenshots. */
const props = defineProps<{ target: () => Element | null | undefined, cursor?: boolean }>()
const root = ref<HTMLElement>()
const rect = useSceneRect(() => props.target(), root)
const pad = 5
</script>

<template>
  <div ref="root" class="pointer-events-none absolute inset-0 z-50" aria-hidden="true">
    <template v-if="rect">
      <div
        class="highlight-ring absolute rounded-xl border-2"
        :style="{ left: `${rect.x - pad}px`, top: `${rect.y - pad}px`, width: `${rect.w + pad * 2}px`, height: `${rect.h + pad * 2}px` }"
      />
      <svg
        v-if="cursor"
        viewBox="0 0 24 24"
        class="highlight-cursor absolute size-10 drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)]"
        :style="{ left: `${rect.x + rect.w / 2 + 2}px`, top: `${rect.y + rect.h / 2 + 4}px` }"
      >
        <path d="M4 2 L4 19 L8.5 15 L11.5 22 L14.5 20.7 L11.6 14 L17.5 14 Z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round" />
      </svg>
    </template>
  </div>
</template>

<style scoped>
.highlight-ring {
  border-color: var(--promo-accent);
  box-shadow: 0 0 0 5px color-mix(in srgb, var(--promo-accent) 12%, transparent);
}
</style>
