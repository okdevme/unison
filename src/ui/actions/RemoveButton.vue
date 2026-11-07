<script setup lang="ts">
import type { ParticipantView } from '@/core/protocol'
import { Trash2 } from '@lucide/vue'
import { computed } from 'vue'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import Tip from '@/ui/Tip.vue'

/** Removes a video from Unison; the main video takes the others along. */
const props = withDefaults(defineProps<{
  participant: ParticipantView
  followers: number
  /** Ask before removing the main video with others; off when the parent asks itself. */
  confirm?: boolean
}>(), { confirm: true })
const emit = defineEmits<{ remove: [] }>()

const withOthers = computed(() => props.participant.role === 'anchor' && props.followers > 0)
const label = computed(() => (withOthers.value
  ? 'Remove and stop syncing'
  : 'Remove from Unison'))
</script>

<template>
  <AlertDialog v-if="withOthers && confirm">
    <Tip :text="label">
      <AlertDialogTrigger as-child>
        <Button size="icon-sm" variant="ghost" :aria-label="label">
          <Trash2 class="size-4" />
        </Button>
      </AlertDialogTrigger>
    </Tip>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Remove the main video?</AlertDialogTitle>
        <AlertDialogDescription>
          All synced videos are removed from Unison as well.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction @click="emit('remove')">
          Remove all
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  <Tip v-else :text="label">
    <Button size="icon-sm" variant="ghost" :aria-label="label" @click="emit('remove')">
      <Trash2 class="size-4" />
    </Button>
  </Tip>
</template>
