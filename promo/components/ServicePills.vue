<script setup lang="ts">
import { services } from '../content'

/** Supported streaming services as a row of pills. Sized by `font-size`. */
</script>

<template>
  <ul class="services">
    <li v-for="s in services" :key="s.id" :data-service="s.id" class="bg-muted/70">
      <img :src="s.icon" alt="">
      {{ s.name }}
    </li>
  </ul>
</template>

<style scoped>
.services {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5em;
}
li {
  display: flex;
  align-items: center;
  gap: 0.45em;
  padding: 0.3em 0.85em 0.3em 0.3em;
  border-radius: 9999px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: inset 0 0 0 1px var(--border);
}
img {
  width: 1.5em;
  height: 1.5em;
  border-radius: 9999px;
  object-fit: cover;
}
</style>
