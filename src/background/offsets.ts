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

/** A video by its addresses. */
type Video = Pick<ParticipantRecord, 'urlKey' | 'aliasKey'>

/** Keys of a pair, for each of the addresses the two are found at. */
function pairKeys(anchor: Video, follower: Video): string[] {
  const addresses = ({ urlKey, aliasKey }: Video) => aliasKey
    ? [urlKey, aliasKey]
    : [urlKey]
  return addresses(anchor)
    .flatMap(a => addresses(follower).map(f => pairKey(a, f)))
    .filter(key => key !== null)
}

/** Last offset set for each main video / synced video pair, identified by their URL keys. */
export class OffsetMemory {
  constructor(
    private entries: SavedOffsets = {},
    private save: (entries: SavedOffsets) => unknown = saveOffsets,
    private now: () => number = Date.now,
  ) {}

  get(anchor: Video, follower: Video): number | null {
    return pairKeys(anchor, follower)
      .map(key => this.entries[key]?.offset)
      .find(offset => Number.isFinite(offset)) ?? null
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
      for (const key of pairKeys(anchor, p)) {
        if (this.entries[key]?.offset === p.offset)
          continue
        this.entries[key] = {
          offset: p.offset,
          savedAt: this.now(),
        }
        changed = true
      }
    }
    if (changed)
      this.commit()
  }

  forget(anchor: Video, follower: Video): void {
    const keys = pairKeys(anchor, follower).filter(key => key in this.entries)
    for (const key of keys)
      delete this.entries[key]
    if (keys.length)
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
