<script setup lang="ts">
import type { stores } from '../content'

/** "Get it on" badge of a store: black on white in the dark theme, reversed in the light one. Sized by `font-size`. */
defineProps<{ store: typeof stores[number] }>()
</script>

<template>
  <div :data-store="store.id" class="badge bg-foreground text-background">
    <component :is="store.icon" class="icon" />
    <div>
      <div class="line">
        Get it on
      </div>
      <div class="name">
        {{ store.name }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.badge {
  display: flex;
  align-items: center;
  gap: 0.6em;
  padding: 0.6em 1.2em 0.6em 0.9em;
  border-radius: 0.8em;
  line-height: 1.25;
  white-space: nowrap;
}
.icon {
  width: 1.7em;
  height: 1.7em;
}
.line {
  font-size: 0.65em;
  font-weight: 500;
  letter-spacing: -0.01em;
  color: color-mix(in oklab, currentColor 65%, transparent);
}
.name {
  font-size: 1.1em;
  font-weight: 600;
  letter-spacing: -0.03em;
}
</style>
