<script setup lang="ts">
import { Plus, Search } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSortable } from '@/player/composables/useSortable'
import { AUTO } from '@/player/store/arrangement'
import { usePlayer } from '@/player/store/player'
import Tip from '@/ui/Tip.vue'
import LayoutCard from './LayoutCard.vue'

/** Every layout, Auto first. The user's layouts can be filtered and reordered by dragging. */
const player = usePlayer()
const query = ref('')
const list = ref<HTMLElement | null>(null)

const matches = (name: string) => name.toLowerCase().includes(query.value.trim().toLowerCase())
const entries = computed(() => player.library.entries.filter(e => matches(player.library.data(e.id)!.name)))

const sortable = useSortable(list, {
  axis: 'y',
  // Positions in the filtered list map to the places of those layouts in the full one.
  onMove: (from, to) => {
    const all = player.library.entries
    player.moveLayout(all.indexOf(entries.value[from]), all.indexOf(entries.value[to]))
  },
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3">
    <div class="flex gap-2">
      <div class="relative min-w-0 flex-1">
        <Search class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input v-model="query" placeholder="Search layouts" class="h-9 pl-8" aria-label="Search layouts" />
      </div>
      <Tip text="New layout">
        <Button variant="secondary" size="icon" class="h-9" @click="player.createLayout()">
          <Plus />
        </Button>
      </Tip>
    </div>
    <div class="-mr-2 min-h-0 flex-1 overflow-y-auto scrollbar-thin pr-2">
      <div class="flex flex-col gap-2 pb-2">
        <LayoutCard v-if="matches('Auto')" :id="AUTO" />
        <div ref="list" class="flex flex-col gap-2">
          <div
            v-for="(entry, i) in entries"
            :key="entry.id"
            data-sortable
            class="touch-none"
            :style="sortable.itemStyle(i)"
            @pointerdown="sortable.onPointerDown($event, i)"
          >
            <LayoutCard :id="entry.id" />
          </div>
        </div>
        <p v-if="!entries.length && query.trim()" class="text-muted-foreground px-1 py-4 text-center text-xs leading-relaxed">
          No layouts match the search
        </p>
      </div>
    </div>
  </div>
</template>
