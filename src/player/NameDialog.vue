<script setup lang="ts">
import type { NameRequest } from './dialogs'
import { ref } from 'vue'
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

const props = defineProps<{ request: NameRequest }>()
const name = ref(props.request.value)

function submit() {
  const value = name.value.trim()
  if (value)
    props.request.resolve(value)
}
</script>

<template>
  <Dialog :open="true" @update:open="!$event && request.resolve(null)">
    <DialogContent class="sm:max-w-sm">
      <form class="grid gap-4" @submit.prevent="submit">
        <DialogHeader>
          <DialogTitle>{{ request.title }}</DialogTitle>
          <DialogDescription>
            {{ request.description ?? 'Layouts are kept in this browser.' }}
          </DialogDescription>
        </DialogHeader>
        <Input v-model="name" aria-label="Name" maxlength="80" @focus="($event.target as HTMLInputElement).select()" />
        <DialogFooter>
          <DialogClose as-child>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" :disabled="!name.trim()">
            {{ request.action }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
