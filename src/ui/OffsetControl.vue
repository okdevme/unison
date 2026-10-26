<script setup lang="ts">
import { ref, watch } from 'vue'
import { Crosshair } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatTime, parseTime } from '@/lib/time'

const props = defineProps<{ offset: number | null; canCapture: boolean }>()
const emit = defineEmits<{ set: [offset: number]; nudge: [delta: number]; capture: [] }>()

const steps = [-5, -1, -0.1, 0.1, 1, 5]
const text = ref('')
const editing = ref(false)
const invalid = ref(false)

function show(offset: number | null) {
  text.value = offset === null ? '' : formatTime(offset, { millis: true })
  invalid.value = false
}

watch(
  () => props.offset,
  (offset) => {
    if (!editing.value) show(offset)
  },
  { immediate: true },
)

function commit() {
  editing.value = false
  if (!text.value.trim()) return show(props.offset)
  const value = parseTime(text.value)
  if (value === null) {
    invalid.value = true
    return
  }
  emit('set', value)
  show(value)
}

function label(step: number) {
  const abs = Math.abs(step)
  return `${step < 0 ? '−' : '+'}${abs < 1 ? `${abs * 1000}ms` : `${abs}s`}`
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex items-center gap-2">
      <label class="flex-1">
        <span class="sr-only">Offset</span>
        <Input
          v-model="text"
          :aria-invalid="invalid || undefined"
          placeholder="e.g. 1:23.5"
          class="h-8 font-mono text-sm tabular-nums"
          @focus="editing = true"
          @blur="commit"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
          @keydown.esc="
            editing = false;
            show(offset)
          "
        />
      </label>
      <Button
        size="sm"
        variant="secondary"
        :disabled="!canCapture"
        title="Set the offset so that the current positions of both videos line up"
        @click="emit('capture')"
      >
        <Crosshair />
        Match current
      </Button>
    </div>
    <div v-if="offset !== null" class="grid grid-cols-6 gap-1">
      <Button
        v-for="step in steps"
        :key="step"
        size="xs"
        variant="outline"
        class="font-mono tabular-nums"
        :title="step > 0 ? `Delay this video by ${Math.abs(step)} s` : `Advance this video by ${Math.abs(step)} s`"
        @click="emit('nudge', step)"
      >
        {{ label(step) }}
      </Button>
    </div>
    <p class="text-muted-foreground text-[11px] leading-snug">
      <template v-if="offset === null">
        Enter the main video position where this video starts, press “Match current”, or simply start this video at
        the right moment while the main video plays.
      </template>
      <template v-else>Main video position at which this video starts.</template>
    </p>
  </div>
</template>
