import type { ComputedRef, Ref } from 'vue'
import type { Arrangement } from './arrangement'
import type { Saved } from './saved'
import type { ParticipantView, PlayerHandoff, ViewState } from '@/core/protocol'
import { useDebounceFn } from '@vueuse/core'
import { watch } from 'vue'
import { syncOrder } from '@/core/layout/slots'
import { AUTO } from './arrangement'

export interface MemoryHost {
  state: Readonly<Ref<ViewState | null>>
  participants: ComputedRef<ParticipantView[]>
  byId: ComputedRef<Map<string, ParticipantView>>
  anchor: ComputedRef<ParticipantView | null>
  mode: Ref<'player' | 'edit'>
  saved: Saved
  arrangement: Arrangement
}

/**
 * Keeps the arrangement in step with the videos in Unison: remembered per main video, brought back with it, and handed
 * over when another player takes this one's place.
 */
export function createMemory({ state, participants, byId, anchor, mode, saved, arrangement }: MemoryHost) {
  const { library, prefs, ready, stored, persistPrefs } = saved
  const { selected, previous, order, hidden, isAuto, layout, capacity, giveSlots } = arrangement

  /** What the previous player handed over, until applied. */
  let handedOver: PlayerHandoff | null = null
  let main: string | null | undefined

  function memoryOf(key: string) {
    return prefs.mains[key] ?? {
      layout: prefs.layout,
      order: [],
      hidden: [],
      savedAt: 0,
    }
  }

  /** Remember a picked layout as the default, for everything and for the current main video. */
  function remember(id: string) {
    if (id !== AUTO && library.pending(id) === 'new')
      return
    prefs.layout = id
    const key = anchor.value?.urlKey
    if (key) {
      prefs.mains[key] = {
        ...memoryOf(key),
        layout: id,
        savedAt: Date.now(),
      }
    }
    persistPrefs()
  }

  /** The layout and arrangement last used with this main video. */
  function restore(key: string | null) {
    const memory = key ? prefs.mains[key] : undefined
    const id = memory?.layout ?? prefs.layout
    selected.value = id === AUTO || library.get(id)
      ? id
      : AUTO
    const free = new Map<string, string[]>()
    for (const p of participants.value) {
      free.set(p.urlKey, [
        ...(free.get(p.urlKey) ?? []),
        p.id,
      ])
    }
    const take = (urlKey: string | null) => (urlKey
      ? free.get(urlKey)?.shift() ?? null
      : null)
    order.value = (memory?.order ?? []).map(take)
    const hiddenKeys = new Set(memory?.hidden ?? [])
    hidden.value = participants.value.filter(p => hiddenKeys.has(p.urlKey)).map(p => p.id)
  }

  /** Carry on where the previous player was. */
  function takeOver(from: PlayerHandoff) {
    library.restore(from.layouts)
    library.sync(stored())
    selected.value = from.selected === AUTO || library.get(from.selected)
      ? from.selected
      : AUTO
    previous.value = from.previous
    mode.value = from.mode
    order.value = [...from.order]
    hidden.value = [...from.hidden]
  }

  function snapshot(): PlayerHandoff {
    // Plain copies: the state is reactive.
    return JSON.parse(JSON.stringify({
      layouts: library.snapshot(),
      selected: selected.value,
      previous: previous.value,
      mode: mode.value,
      order: order.value,
      hidden: hidden.value,
    } satisfies PlayerHandoff)) as PlayerHandoff
  }

  watch([participants, ready], () => {
    if (!ready.value || !state.value)
      return
    const key = anchor.value?.urlKey ?? null
    if (handedOver) {
      main = key
      takeOver(handedOver)
      handedOver = null
    }
    else if (key !== main) {
      main = key
      restore(key)
    }
    const ids = participants.value.map(p => p.id)
    const { order: next, added } = syncOrder(order.value, ids, capacity())
    // State arrives several times a second: only an actual change may touch the arrangement.
    if (next.length !== order.value.length || next.some((id, i) => id !== order.value[i]))
      order.value = next
    if (hidden.value.some(id => !ids.includes(id)))
      hidden.value = hidden.value.filter(id => ids.includes(id))
    // New videos get a slot of their own when the layout has no free one.
    if (!isAuto.value)
      giveSlots(added.filter(id => next.indexOf(id) >= layout.value.slots.length))
  }, { immediate: true })

  const persistArrangement = useDebounceFn(() => {
    const key = anchor.value?.urlKey
    if (!key || !ready.value)
      return
    const urlKey = (id: string | null) => (id && byId.value.get(id)?.urlKey) || null
    prefs.mains[key] = {
      ...memoryOf(key),
      order: order.value.map(urlKey),
      hidden: hidden.value.map(urlKey).filter((k): k is string => k !== null),
      savedAt: Date.now(),
    }
    persistPrefs()
  }, 500)
  watch([order, hidden], persistArrangement, { deep: true })

  return {
    remember,
    snapshot,
    /** Carry on where the previous player was, once the first state is there. */
    handOver: (from: PlayerHandoff) => {
      handedOver = from
    },
  }
}

export type Memory = ReturnType<typeof createMemory>
