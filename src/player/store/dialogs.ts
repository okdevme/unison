import type { ShallowRef } from 'vue'
import type { Aspect } from '@/core/layout/geometry'
import { shallowRef } from 'vue'

interface Request<T> {
  /** Tells requests apart, e.g. to key the dialog. */
  id: number
  /** Answers once; later answers are ignored. */
  resolve: (answer: T) => void
}

let nextId = 1

export interface NameRequest extends Request<string | null> {
  title: string
  description?: string
  value: string
  action: string
}

export interface ConfirmRequest extends Request<boolean> {
  title: string
  description: string
  action: string
}

export interface AspectRequest extends Request<Aspect | null> {
  value: Aspect
}

function asker<R extends Request<T>, T>(slot: ShallowRef<R | null>) {
  return (request: Omit<R, 'resolve' | 'id'>) => new Promise<T>((resolve) => {
    let answered = false
    const current = {
      ...request,
      id: nextId++,
      resolve: (answer: T) => {
        if (answered)
          return
        answered = true
        if (slot.value === current)
          slot.value = null
        resolve(answer)
      },
    } as R
    slot.value = current
  })
}

/** Modal questions asked from anywhere in the player, rendered once at its root. */
export function createDialogs() {
  const name = shallowRef<NameRequest | null>(null)
  const confirm = shallowRef<ConfirmRequest | null>(null)
  const aspect = shallowRef<AspectRequest | null>(null)
  const askAspect = asker<AspectRequest, Aspect | null>(aspect)

  return {
    name,
    confirm,
    aspect,
    askName: asker<NameRequest, string | null>(name),
    ask: asker<ConfirmRequest, boolean>(confirm),
    askAspect: (value: Aspect) => askAspect({ value }),
  }
}

export type Dialogs = ReturnType<typeof createDialogs>
