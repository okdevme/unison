import type { Rect } from '@/core/layout/geometry'
import type { Layout } from '@/core/layout/types'
import { browser } from 'wxt/browser'
import { MAX_SLOTS } from '@/core/layout/slots'

const LAYOUTS_KEY = 'unison:layouts'
const PREFS_KEY = 'unison:player'
/** Main videos remembered beyond this are forgotten, oldest first. */
const MAX_MAIN_VIDEOS = 200

/** Player state remembered per main video. */
export interface MainVideoMemory {
  /** Layout last picked while this was the main video. */
  layout: string
  /** URL keys of the videos by slot. */
  order: (string | null)[]
  /** URL keys of videos hidden from the player. */
  hidden: string[]
  savedAt: number
}

export interface PlayerPrefs {
  /** Layout picked last, for main videos without one of their own. */
  layout: string
  subtitles: boolean
  /** By URL key of the main video. */
  mains: Record<string, MainVideoMemory>
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function isRect(v: unknown): v is Rect {
  const r = v as Rect | null
  return !!r && isNumber(r.x) && isNumber(r.y) && isNumber(r.w) && isNumber(r.h) && r.w > 0 && r.h > 0
}

function isLayout(v: unknown): v is Layout {
  const l = v as Layout | null
  return !!l
    && typeof l.id === 'string'
    && typeof l.name === 'string'
    && isNumber(l.aspect?.w) && isNumber(l.aspect?.h) && l.aspect.w > 0 && l.aspect.h > 0
    && Array.isArray(l.slots)
    && l.slots.every(s => typeof s?.id === 'string' && isRect(s.rect))
}

function layoutsOf(value: unknown): Layout[] {
  return Array.isArray(value)
    ? value.filter(isLayout).map(layout => ({
        ...layout,
        slots: layout.slots.slice(0, MAX_SLOTS),
      }))
    : []
}

export async function loadLayouts(): Promise<Layout[]> {
  const data = await browser.storage.local.get(LAYOUTS_KEY)
  return layoutsOf(data[LAYOUTS_KEY])
}

export async function saveLayouts(layouts: Layout[]): Promise<void> {
  await browser.storage.local.set({ [LAYOUTS_KEY]: layouts })
}

/** Layouts saved by another player tab. */
export function watchLayouts(callback: (layouts: Layout[]) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && LAYOUTS_KEY in changes)
      callback(layoutsOf(changes[LAYOUTS_KEY].newValue))
  }
  browser.storage.onChanged.addListener(listener)
  return () => browser.storage.onChanged.removeListener(listener)
}

export async function loadPrefs(): Promise<PlayerPrefs> {
  const data = await browser.storage.local.get(PREFS_KEY)
  const stored = data[PREFS_KEY] as Partial<PlayerPrefs> | undefined
  return {
    layout: typeof stored?.layout === 'string'
      ? stored.layout
      : 'auto',
    subtitles: stored?.subtitles !== false,
    mains: stored?.mains && typeof stored.mains === 'object'
      ? stored.mains
      : {},
  }
}

export async function savePrefs(prefs: PlayerPrefs): Promise<void> {
  const keys = Object.keys(prefs.mains)
  if (keys.length > MAX_MAIN_VIDEOS) {
    keys
      .sort((a, b) => prefs.mains[a].savedAt - prefs.mains[b].savedAt)
      .slice(0, keys.length - MAX_MAIN_VIDEOS)
      .forEach(key => delete prefs.mains[key])
  }
  // A plain copy: the prefs may be reactive.
  await browser.storage.local.set({
    [PREFS_KEY]: JSON.parse(JSON.stringify(prefs)),
  })
}
