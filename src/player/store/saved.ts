import type { PlayerPrefs } from './storage'
import type { Layout } from '@/core/layout/types'
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { AUTO } from './arrangement'
import { LayoutLibrary } from './library'
import { loadLayouts, loadPrefs, saveLayouts, savePrefs, watchLayouts } from './storage'

/** The saved layouts and preferences, loaded once mounted (`ready`) and kept in step with other player tabs. */
export function createSaved() {
  /** Layouts this tab wrote: their change events are not news. */
  const written: string[] = []
  const library = reactive(new LayoutLibrary([], {
    save: (layouts) => {
      written.push(JSON.stringify(layouts))
      written.splice(0, written.length - 20)
      void saveLayouts(layouts)
    },
    id: () => crypto.randomUUID(),
  })) as unknown as LayoutLibrary
  const prefs = reactive<PlayerPrefs>({ layout: AUTO, subtitles: true, mains: {} })
  const ready = ref(false)
  /** Saved layouts as last read from storage. */
  let stored: readonly Layout[] = []
  /** Stored prefs are replaced only once they were loaded. */
  function persistPrefs() {
    if (ready.value)
      void savePrefs(prefs)
  }

  onMounted(async () => {
    const [layouts, storedPrefs] = await Promise.all([
      loadLayouts(),
      loadPrefs(),
    ])
    stored = layouts
    library.sync(layouts)
    Object.assign(prefs, storedPrefs)
    ready.value = true
  })

  // Another player tab saved layouts.
  const unwatch = watchLayouts((layouts) => {
    stored = layouts
    if (!written.includes(JSON.stringify(layouts)))
      library.sync(layouts)
  })
  onBeforeUnmount(unwatch)

  return {
    library,
    prefs,
    ready,
    stored: () => stored,
    persistPrefs,
  }
}

export type Saved = ReturnType<typeof createSaved>
