<script setup lang="ts">
import { formatForDisplay, useAppHotkeyList } from '@tanstack/vue-hotkeys'
import { computed } from 'vue'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { useEmbed } from '@/player/embed'

const emit = defineEmits<{ close: [] }>()

const list = useAppHotkeyList()
/** Closing the player is for a player in a page only. */
const embedded = !!useEmbed()

interface Group {
  name: string
  rows: { name: string, keys: string[] }[]
}

/** Rows of the cheat sheet: actions with several keys share a row, digit seeks are one row. */
const groups = computed(() => {
  const result: { name: string, rows: { name: string, keys: string[] }[] }[] = []
  for (const item of list.value) {
    const hotkey = item.appHotkey.hotkey
    if (!hotkey || (item.appHotkey.id === 'view.close' && !embedded))
      continue
    const group = String(item.appHotkey.meta?.group ?? 'Other')
    let entry = result.find(g => g.name === group)
    if (!entry)
      result.push(entry = { name: group, rows: [] })
    const seek = item.appHotkey.id.startsWith('playback.seek')
    const name = seek
      ? 'Go to 0-90%'
      : String(item.appHotkey.meta?.name ?? item.appHotkey.id)
    const row = entry.rows.find(r => r.name === name)
    const key = formatForDisplay(hotkey)
    if (row && seek) {
      row.keys = [row.keys[0], key]
    }
    else if (row) {
      row.keys.push(key)
    }
    else {
      entry.rows.push({
        name,
        keys: [key],
      })
    }
  }
  return result
})

const cols = computed(() => {
  const cols: Group[][] = [[], []]
  const rows = (col: Group[]) => col.reduce((c, group) => c + 2 + group.rows.length, 0)
  for (const group of groups.value) {
    cols.reduce(
      (a, b) => rows(b) < rows(a)
        ? b
        : a,
      cols[0],
    )
      .push(group)
  }
  return cols
})
</script>

<template>
  <Dialog :open="true" @update:open="!$event && emit('close')">
    <DialogContent class="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>Use Unison Player like a pro.</DialogDescription>
      </DialogHeader>
      <div class="grid gap-8 grid-cols-2">
        <div v-for="(colGroups, colIndex) in cols" :key="colIndex" class="grid gap-5">
          <section v-for="group in colGroups" :key="group.name">
            <h3 class="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
              {{ group.name }}
            </h3>
            <dl class="space-y-1.5 text-sm">
              <div v-for="row in group.rows" :key="row.name" class="flex items-center justify-between gap-4">
                <dt>{{ row.name }}</dt>
                <dd class="flex shrink-0 items-center gap-1">
                  <template v-for="(key, i) in row.keys" :key="key">
                    <span v-if="i" class="text-muted-foreground text-xs">{{ row.name.startsWith('Go to 0') ? '–' : 'or' }}</span>
                    <Kbd>{{ key }}</Kbd>
                  </template>
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
