<script setup lang="ts">
import { scenes } from './scenes'

const theme = new URLSearchParams(location.search).get('theme') ?? 'dark'
const scale = 0.5
</script>

<template>
  <div class="bg-background text-foreground min-h-screen space-y-8 p-8">
    <h1 class="text-xl font-semibold">
      Store images
      <a class="text-muted-foreground ml-3 text-sm font-normal underline" :href="`?theme=${theme === 'dark' ? 'light' : 'dark'}`">
        switch to {{ theme === 'dark' ? 'light' : 'dark' }}
      </a>
    </h1>
    <div class="flex flex-wrap gap-8">
      <a v-for="s in scenes" :key="s.id" :href="`?scene=${s.id}&theme=${theme}`" class="space-y-2">
        <div class="text-muted-foreground text-sm">{{ s.id }} · {{ s.width }}×{{ s.height }}</div>
        <div class="overflow-hidden rounded border" :style="{ width: `${s.width * scale}px`, height: `${s.height * scale}px` }">
          <iframe
            :src="`?scene=${s.id}&theme=${theme}`"
            :width="s.width"
            :height="s.height"
            class="pointer-events-none origin-top-left"
            :style="{ transform: `scale(${scale})` }"
          />
        </div>
      </a>
    </div>
  </div>
</template>
