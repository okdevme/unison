<script setup lang="ts">
import { ArrowLeft, ArrowRight, EllipsisVertical, Lock, Plus, Puzzle, RotateCw, Star, X } from '@lucide/vue'
import icon from '@/assets/icon.svg'
import { cn } from '@/lib/utils'

/** Fake Chrome window. The default slot is the page, `side` a side panel, `overlay` floats over the page (popup). */
defineProps<{
  tabs: { title: string, favicon: string, active?: boolean }[]
  url: string
  /** The Unison toolbar icon is pressed (popup or side panel open). */
  extensionActive?: boolean
}>()
</script>

<template>
  <div class="flex flex-col overflow-hidden rounded-xl border border-black/10 bg-zinc-200 shadow-2xl shadow-black/40 dark:border-white/10 dark:bg-[#1f1f23]">
    <div class="flex h-10 shrink-0 items-end gap-1 px-3">
      <div class="mr-2 flex gap-1.5 self-center">
        <span class="size-3 rounded-full bg-[#ff5f57]" />
        <span class="size-3 rounded-full bg-[#febc2e]" />
        <span class="size-3 rounded-full bg-[#28c840]" />
      </div>
      <div
        v-for="(t, i) in tabs"
        :key="i"
        :class="cn(
          'flex h-8 w-56 min-w-0 items-center gap-2 rounded-t-lg px-3 text-xs',
          t.active ? 'bg-white text-zinc-900 dark:bg-[#35363a] dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400',
        )"
      >
        <img :src="t.favicon" alt="" class="size-4 shrink-0">
        <span class="min-w-0 flex-1 truncate">{{ t.title }}</span>
        <X class="size-3.5 shrink-0 opacity-60" />
      </div>
      <Plus class="mb-2 ml-1 size-4 text-zinc-500" />
    </div>

    <div class="flex h-11 shrink-0 items-center gap-3 bg-white px-3 text-zinc-600 dark:bg-[#35363a] dark:text-zinc-300">
      <ArrowLeft class="size-4" />
      <ArrowRight class="size-4 opacity-40" />
      <RotateCw class="size-4" />
      <div class="flex h-8 flex-1 items-center gap-2 rounded-full bg-zinc-100 px-4 text-sm dark:bg-[#202124]">
        <Lock class="size-3.5 opacity-70" />
        <span class="truncate text-zinc-800 dark:text-zinc-200">{{ url }}</span>
        <Star class="ml-auto size-4 opacity-70" />
      </div>
      <Puzzle class="size-4" />
      <div
        data-extension-icon
        :class="cn('flex size-8 items-center justify-center rounded-full', extensionActive && 'bg-primary/20 ring-primary/50 ring-1')"
      >
        <img :src="icon" alt="" class="size-[18px]">
      </div>
      <div class="size-6 rounded-full bg-gradient-to-br from-amber-400 to-pink-500" />
      <EllipsisVertical class="size-4" />
    </div>

    <div class="relative flex min-h-0 flex-1 border-t border-black/10 dark:border-white/10">
      <div class="relative min-w-0 flex-1 overflow-hidden">
        <slot />
      </div>
      <div v-if="$slots.side" class="relative shrink-0 overflow-hidden border-l border-black/10 dark:border-white/10">
        <slot name="side" />
      </div>
      <slot name="overlay" />
    </div>
  </div>
</template>
