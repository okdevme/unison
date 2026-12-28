<script setup lang="ts">
import { Plus, X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { MAX_SLOTS } from '@/core/layout/layout'
import SlotList from '@/player/layouts/SlotList.vue'
import { usePlayer } from '@/player/store/player'
import Tip from '@/ui/Tip.vue'

/** The slots of the edited layout from the bottom-most to the top-most, and a way to add one. */
const player = usePlayer()
</script>

<template>
  <div class="flex items-center gap-2">
    <SlotList horizontal class="min-w-0">
      <template #slot-actions="{ row }">
        <Tip text="Remove slot">
          <Button size="icon-xs" variant="ghost" aria-label="Remove slot" @click="player.removeSlot(row.slot!.id)">
            <X />
          </Button>
        </Tip>
      </template>
    </SlotList>
    <Tip v-if="player.rows.every(row => row.slot)" :text="player.canAddSlot ? 'Add slot' : `Maximum ${MAX_SLOTS} slots`">
      <span class="inline-flex shrink-0">
        <Button size="icon-sm" variant="outline" class="shrink-0 bg-card/40! border-border! hover:border-primary! size-9!" :disabled="!player.canAddSlot" aria-label="Add slot" @click="player.addSlot()">
          <Plus class="size-3.5 text-foreground" />
        </Button>
      </span>
    </Tip>
  </div>
</template>
