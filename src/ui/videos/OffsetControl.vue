<script setup lang="ts">
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Crosshair, X } from '@lucide/vue'
import { ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatTime, parseTime } from '@/lib/time'
import Tip from '@/ui/Tip.vue'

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
  return abs < 1
    ? `${abs * 1000}ms`
    : `${abs}s`
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex items-center gap-2">
      <div class="flex min-w-0 flex-1">
        <template v-if="offset !== null">
          <Tip v-for="b in before" :key="b.step">
            <template #text>
              {{ nudgeLabel(b.step) }}
              <span class="text-background/70">
                {{ nudgeHint(b.step) }}
              </span>
            </template>
            <Button
              size="icon-sm"
              variant="outline"
              class="shadow-none focus-visible:z-10 border-none!"
              :class="b.class"
              @click="emit('nudge', b.step)"
            >
              <component :is="b.icon" />
            </Button>
          </Tip>
        </template>
        <label class="min-w-0 flex-1">
          <span class="sr-only">Starts at</span>
          <Tip text="Starts at">
            <Input
              v-model="text"
              :aria-invalid="invalid || undefined"
              placeholder="e.g. 1:23.5"
              class="relative h-8 font-mono text-sm text-center tabular-nums border-none!
                transition-all hover:bg-accent hover:text-accent-foreground dark:hover:bg-input/50 focus-visible:z-10"
              :class="offset !== null && 'rounded-none shadow-none'"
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
          <Tip v-for="b in after" :key="b.step">
            <template #text>
              {{ nudgeLabel(b.step) }}
              <span class="text-background/70">
                {{ nudgeHint(b.step) }}
              </span>
            </template>
            <Button
              size="icon-sm"
              variant="outline"
              class="shadow-none focus-visible:z-10 border-none!"
              :class="b.class"
              @click="emit('nudge', b.step)"
            >
              <component :is="b.icon" />
            </Button>
          </Tip>
        </template>
      </div>
      <Tip v-if="offset !== null" text="Clear">
        <Button
          size="icon-sm"
          variant="outline"
          class="shadow-none focus-visible:z-10 border-none!"
          @click="emit('clear')"
        >
          <X />
        </Button>
      </Tip>
      <Tip v-else text="Match current">
        <span class="inline-flex">
          <Button
            size="icon-sm"
            variant="outline"
            class="shadow-none focus-visible:z-10 border-none!"
            :disabled="!canCapture"
            @click="emit('capture')"
          >
            <Crosshair />
          </Button>
        </span>
      </Tip>
    </div>
  </div>
</template>
