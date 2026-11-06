<script setup lang="ts">
import type { AspectRequest } from './dialogs'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { fit } from '@/core/layout'

const props = defineProps<{ request: AspectRequest }>()
const width = ref(String(props.request.value.w))
const height = ref(String(props.request.value.h))

function parse(text: string) {
  const n = Number(text.replace(',', '.'))
  return Number.isFinite(n) && n > 0 && n <= 10_000
    ? n
    : null
}
const aspect = computed(() => {
  const w = parse(width.value)
  const h = parse(height.value)
  // Extreme shapes leave no room for videos.
  return w && h && w / h >= 0.1 && w / h <= 10
    ? { w, h }
    : null
})
const preview = computed(() => (aspect.value
  ? fit({ w: 96, h: 64 }, aspect.value.w / aspect.value.h)
  : null))

function submit() {
  if (aspect.value)
    props.request.resolve(aspect.value)
}
</script>

<template>
  <Dialog :open="true" @update:open="!$event && request.resolve(null)">
    <DialogContent class="sm:max-w-sm">
      <form class="grid gap-4" @submit.prevent="submit">
        <DialogHeader>
          <DialogTitle>Custom aspect ratio</DialogTitle>
          <DialogDescription>Width to height of the layout, e.g. 21 : 9 or 2.39 : 1.</DialogDescription>
        </DialogHeader>
        <div class="flex items-center gap-4">
          <div class="flex flex-1 items-center gap-2">
            <Input v-model="width" inputmode="decimal" aria-label="Width" class="text-center font-mono" :aria-invalid="!parse(width) || undefined" />
            <span class="text-muted-foreground">:</span>
            <Input v-model="height" inputmode="decimal" aria-label="Height" class="text-center font-mono" :aria-invalid="!parse(height) || undefined" />
          </div>
          <div class="relative h-16 w-24 shrink-0">
            <div
              v-if="preview"
              class="border-foreground/50 bg-foreground/10 absolute rounded-sm border"
              :style="{ left: `${preview.x}px`, top: `${preview.y}px`, width: `${preview.w}px`, height: `${preview.h}px` }"
            />
          </div>
        </div>
        <DialogFooter>
          <DialogClose as-child>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" :disabled="!aspect">
            Apply
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
