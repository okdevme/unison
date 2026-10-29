<script setup lang="ts">
import { steps } from '../content'

/** Shared canvas and type scale. Each scene positions its own copy, UI and video fragments. */
const props = defineProps<{ step: number }>()
const s = steps[props.step - 1]
</script>

<template>
  <div class="store-surface text-foreground relative size-full overflow-hidden">
    <header class="step-copy">
      <h1 v-html="s.title" />
      <p v-html="s.caption" />
    </header>
    <slot />
  </div>
</template>

<style scoped>
.step-copy {
  position: absolute;
  z-index: 2;
  top: 72px;
  left: 72px;
  width: 500px;
}

h1 {
  font-size: 72px;
  font-weight: 750;
  line-height: 1.04;
  letter-spacing: -0.045em;
  text-wrap: balance;
}

p {
  margin-top: 24px;
  color: var(--promo-copy);
  font-size: 28px;
  line-height: 1.4;
  text-wrap: pretty;
}
</style>
