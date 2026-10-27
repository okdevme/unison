<script setup lang="ts">
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Crosshair, X } from '@lucide/vue'
import { ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatTime, parseTime } from '@/lib/time'
import Tip from './Tip.vue'

const props = defineProps<{ offset: number | null, canCapture: boolean }>()
const emit = defineEmits<{ set: [offset: number], clear: [], nudge: [delta: number], capture: [] }>()

const before = [
  { step: 1, icon: ChevronsLeft, class: 'rounded-r-none' },
  { step: 0.1, icon: ChevronLeft, class: 'rounded-none' },
]
const after = [
  { step: -0.1, icon: ChevronRight, class: 'rounded-none' },
  { step: -1, icon: ChevronsRight, class: 'rounded-l-none' },
]
const text = ref('')
const editing = ref(false)
const invalid = ref(false)

function show(offset: number | null) {
  text.value = offset === null
    ? ''
    : formatTime(offset, { millis: true })
  invalid.value = false
}

watch(
  () => props.offset,
  (offset) => {
    if (!editing.value)
      show(offset)
  },
  { immediate: true },
)

function commit() {
  editing.value = false
  if (!text.value.trim())
    return show(props.offset)
  const value = parseTime(text.value)
  if (value === null) {
    invalid.value = true
    return
  }
  emit('set', value)
  show(value)
}

function nudgeLabel(step: number) {
  return step > 0
    ? 'Delay video'
    : 'Advance video'
}

function nudgeHint(step: number) {
  const abs = Math.abs(step)
  const amount = `${step < 0
    ? '-'
    : '+'}${abs < 1
    ? `${abs * 1000}ms`
    : `${abs}s`}`
  return `Offset ${amount}`
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex items-center gap-2">
      <div class="flex min-w-0 flex-1 -space-x-px">
        <template v-if="offset !== null">
          <Tip v-for="b in before" :key="b.step" :text="nudgeLabel(b.step)" :hint="nudgeHint(b.step)">
            <Button
              size="icon-sm"
              variant="outline"
              class="shadow-none focus-visible:z-10"
              :class="b.class"
              @click="emit('nudge', b.step)"
            >
              <component :is="b.icon" />
            </Button>
          </Tip>
        </template>
        <label class="min-w-0 flex-1">
          <span class="sr-only">Offset</span>
          <Tip text="Offset" hint="Main video position at which this video starts">
            <Input
              v-model="text"
              :aria-invalid="invalid || undefined"
              placeholder="e.g. 1:23.5"
              class="relative h-8 font-mono text-sm tabular-nums focus-visible:z-10"
              :class="offset !== null && 'rounded-none text-center shadow-none'"
              @focus="editing = true"
              @blur="commit"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
              @keydown.esc="
                editing = false;
                show(offset)
              "
            />
          </Tip>
        </label>
        <template v-if="offset !== null">
          <Tip v-for="b in after" :key="b.step" :text="nudgeLabel(b.step)" :hint="nudgeHint(b.step)">
            <Button
              size="icon-sm"
              variant="outline"
              class="shadow-none focus-visible:z-10"
              :class="b.class"
              @click="emit('nudge', b.step)"
            >
              <component :is="b.icon" />
            </Button>
          </Tip>
        </template>
      </div>
      <Tip v-if="offset !== null" text="Clear the offset">
        <Button
          size="icon-sm"
          variant="outline"
          class="shadow-none focus-visible:z-10"
          @click="emit('clear')"
        >
          <X />
        </Button>
      </Tip>
      <Tip v-else text="Set the offset so that the current positions of both videos line up">
        <span class="inline-flex">
          <Button
            size="sm"
            variant="secondary"
            :disabled="!canCapture"
            @click="emit('capture')"
          >
            <Crosshair />
            Match current
          </Button>
        </span>
      </Tip>
    </div>
    <p v-if="offset === null" class="text-muted-foreground text-[11px] leading-snug">
      Start this video at the right moment while the main video plays,
      or manually enter the main video position where this video should start.
    </p>
  </div>
</template>
