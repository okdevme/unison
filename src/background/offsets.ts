import type { ParticipantRecord } from '@/core/types'
import { browser } from 'wxt/browser'

const KEY = 'unison:offsets'
/** Oldest pairs are dropped beyond this. */
export const MAX_PAIRS = 500

export interface SavedOffset {
  offset: number
  savedAt: number
}

export type SavedOffsets = Record<string, SavedOffset>

export async function loadOffsets(): Promise<SavedOffsets> {
  const data = await browser.storage.local.get(KEY)
  const stored = data[KEY] as SavedOffsets | undefined
  return stored && typeof stored === 'object'
    ? stored
    : {}
}

async function saveOffsets(entries: SavedOffsets): Promise<void> {
  await browser.storage.local.set({ [KEY]: entries })
}

function pairKey(anchorKey: string, followerKey: string): string | null {
  if (!anchorKey || !followerKey)
    return null
  return JSON.stringify([anchorKey, followerKey])
}

/** Last offset set for each main video / synced video pair, identified by their URL keys. */
export class OffsetMemory {
  constructor(
    private entries: SavedOffsets = {},
    private save: (entries: SavedOffsets) => unknown = saveOffsets,
    private now: () => number = Date.now,
  ) {}

  get(anchorKey: string, followerKey: string): number | null {
    const key = pairKey(anchorKey, followerKey)
    const entry = key ? this.entries[key] : undefined
    return entry && Number.isFinite(entry.offset)
      ? entry.offset
      : null
  }

  /** Store the current offsets of all synced videos; writes only when something changed. */
  remember(participants: readonly ParticipantRecord[]): void {
    const anchor = participants.find(p => p.role === 'anchor')
    if (!anchor)
      return
    let changed = false
    for (const p of participants) {
      if (p.role !== 'follower' || p.offset === null)
        continue
      const key = pairKey(anchor.urlKey, p.urlKey)
      if (!key || this.entries[key]?.offset === p.offset)
        continue
      this.entries[key] = {
        offset: p.offset,
        savedAt: this.now(),
      }
      changed = true
    }
    if (changed)
      this.commit()
  }

  forget(anchorKey: string, followerKey: string): void {
    const key = pairKey(anchorKey, followerKey)
    if (!key || !(key in this.entries))
      return
    delete this.entries[key]
    this.commit()
  }

  private commit(): void {
    const keys = Object.keys(this.entries)
    if (keys.length > MAX_PAIRS) {
      keys
        .sort((a, b) => this.entries[a].savedAt - this.entries[b].savedAt)
        .slice(0, keys.length - MAX_PAIRS)
        .forEach(key => delete this.entries[key])
    }
    void this.save({ ...this.entries })
  }
}
