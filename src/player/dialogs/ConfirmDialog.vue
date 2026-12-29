<script setup lang="ts">
import type { ConfirmRequest } from '@/player/store/dialogs'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

const props = defineProps<{ request: ConfirmRequest }>()

/** Closing also fires for the action: let the action's answer come first. */
function dismiss(open: boolean) {
  if (!open)
    setTimeout(() => props.request.resolve(false))
}
</script>

<template>
  <AlertDialog :open="true" @update:open="dismiss">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ request.title }}</AlertDialogTitle>
        <AlertDialogDescription>{{ request.description }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>
          Cancel
        </AlertDialogCancel>
        <AlertDialogAction @click="request.resolve(true)">
          {{ request.action }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
