import type { Layout, LayoutData, LayoutEntry } from '@/core/layout/layout'
import { cloneLayout, copyName, sameLayout } from '@/core/layout/layout'

export type { LayoutEntry }

export type Pending = 'new' | 'changed' | null

const HISTORY = 100

export interface LibraryIO {
  /** Saved layouts changed, in their order. */
  save: (layouts: Layout[]) => void
  id: () => string
}

/** The user's layouts. Unsaved changes stay in memory; saving writes every saved layout through `io`. */
export class LayoutLibrary {
  entries: LayoutEntry[]

  constructor(stored: readonly Layout[], private readonly io: LibraryIO) {
    this.entries = stored.map(layout => entry(layout.id, strip(layout)))
  }

  get(id: string): LayoutEntry | undefined {
    return this.entries.find(e => e.id === id)
  }

  /** What the layout looks like now, with unsaved changes. */
  data(id: string): LayoutData | undefined {
    const e = this.get(id)
    return e && (e.draft ?? e.saved!)
  }

  pending(id: string): Pending {
    const e = this.get(id)
    if (!e)
      return null
    if (!e.saved)
      return 'new'
    return e.draft ? 'changed' : null
  }

  get hasPending(): boolean {
    return this.entries.some(e => this.pending(e.id) !== null)
  }

  get names(): string[] {
    return this.entries.map(e => (e.draft ?? e.saved!).name)
  }

  /** Add a layout that is not saved yet. */
  create(data: LayoutData, at = this.entries.length): string {
    const id = this.io.id()
    this.entries.splice(at, 0, {
      id,
      saved: null,
      draft: cloneLayout(data),
      past: [],
      future: [],
    })
    return id
  }

  /** Change a layout, remembering the previous state for undo. */
  edit(id: string, data: LayoutData): void {
    const e = this.get(id)
    if (!e || sameLayout(data, e.draft ?? e.saved!))
      return
    push(e.past, e.draft ?? e.saved!)
    e.future = []
    set(e, data)
  }

  canUndo(id: string): boolean {
    return !!this.get(id)?.past.length
  }

  canRedo(id: string): boolean {
    return !!this.get(id)?.future.length
  }

  undo(id: string): void {
    const e = this.get(id)
    const previous = e?.past.pop()
    if (!e || !previous)
      return
    push(e.future, e.draft ?? e.saved!)
    set(e, previous)
  }

  redo(id: string): void {
    const e = this.get(id)
    const next = e?.future.pop()
    if (!e || !next)
      return
    push(e.past, e.draft ?? e.saved!)
    set(e, next)
  }

  /** Save the changes of a saved layout. */
  save(id: string): void {
    const e = this.get(id)
    if (!e?.saved || !e.draft)
      return
    e.saved = e.draft
    e.draft = null
    this.persist()
  }

  /**
   * Save under a new name. A new layout is saved as it is; a saved one keeps its last saved version and the
   * changes become a new layout placed after it. Returns the id of the layout that now holds the changes.
   */
  saveAs(id: string, name: string): string {
    const e = this.get(id)
    if (!e)
      return id
    const data = {
      ...cloneLayout(e.draft ?? e.saved!),
      name,
    }
    if (!e.saved) {
      e.saved = data
      e.draft = null
      this.persist()
      return id
    }
    e.draft = null
    const copy = entry(this.io.id(), data)
    this.entries.splice(this.entries.indexOf(e) + 1, 0, copy)
    this.persist()
    return copy.id
  }

  /** Drop unsaved changes; undo brings them back. */
  discard(id: string): void {
    const e = this.get(id)
    if (!e?.saved || !e.draft)
      return
    push(e.past, e.draft)
    e.future = []
    e.draft = null
  }

  /** Rename and save the name right away. A new layout is saved with it. */
  rename(id: string, name: string): void {
    const e = this.get(id)
    if (!e)
      return
    if (!e.saved) {
      this.saveAs(id, name)
      return
    }
    e.saved = { ...e.saved, name }
    if (e.draft)
      set(e, { ...e.draft, name })
    for (const list of [e.past, e.future]) {
      for (const [i, state] of list.entries())
        list[i] = { ...state, name }
    }
    this.persist()
  }

  /** Saved copy of what the layout looks like now, placed after it. */
  duplicate(id: string): string | null {
    const e = this.get(id)
    if (!e)
      return null
    const data = cloneLayout(e.draft ?? e.saved!)
    const copy = entry(this.io.id(), {
      ...data,
      name: copyName(data.name, this.names),
    })
    this.entries.splice(this.entries.indexOf(e) + 1, 0, copy)
    this.persist()
    return copy.id
  }

  remove(id: string): void {
    const e = this.get(id)
    if (!e)
      return
    this.entries.splice(this.entries.indexOf(e), 1)
    if (e.saved)
      this.persist()
  }

  move(from: number, to: number): void {
    const [e] = this.entries.splice(from, 1)
    if (!e)
      return
    this.entries.splice(to, 0, e)
    this.persist()
  }

  /** Saved layouts were changed elsewhere (another player tab). Unsaved changes stay. */
  sync(stored: readonly Layout[]): void {
    const byId = new Map(stored.map(l => [l.id, l]))
    const kept = this.entries.filter(e => !e.saved || byId.has(e.id) || e.draft)
    for (const e of kept) {
      const layout = byId.get(e.id)
      if (!layout) {
        // Deleted elsewhere while it had changes here: keep them as a new layout.
        e.saved = null
        continue
      }
      e.saved = strip(layout)
      if (e.draft && sameLayout(e.draft, e.saved))
        e.draft = null
    }
    const known = new Set(kept.map(e => e.id))
    stored.forEach((layout, i) => {
      if (!known.has(layout.id))
        kept.splice(Math.min(i, kept.length), 0, entry(layout.id, strip(layout)))
    })
    this.entries = kept
  }

  /** Every layout with its unsaved changes and history, to hand over to another player. */
  snapshot(): LayoutEntry[] {
    return this.entries.map(e => ({
      id: e.id,
      saved: e.saved && cloneLayout(e.saved),
      draft: e.draft && cloneLayout(e.draft),
      past: e.past.map(cloneLayout),
      future: e.future.map(cloneLayout),
    }))
  }

  /** Take over what another player handed over; `sync` then brings in what was saved since. */
  restore(entries: readonly LayoutEntry[]): void {
    this.entries = entries.map(e => ({
      id: e.id,
      saved: e.saved && cloneLayout(e.saved),
      draft: e.draft && cloneLayout(e.draft),
      past: e.past.map(cloneLayout),
      future: e.future.map(cloneLayout),
    }))
  }

  private persist(): void {
    this.io.save(this.entries.flatMap(e => (e.saved
      ? [
          {
            id: e.id,
            ...cloneLayout(e.saved),
          },
        ]
      : [])))
  }
}

function entry(id: string, saved: LayoutData): LayoutEntry {
  return {
    id,
    saved,
    draft: null,
    past: [],
    future: [],
  }
}

function strip(layout: Layout): LayoutData {
  const { id: _, ...data } = cloneLayout(layout)
  return data
}

function push(list: LayoutData[], state: LayoutData): void {
  list.push(cloneLayout(state))
  if (list.length > HISTORY)
    list.shift()
}

function set(e: LayoutEntry, data: LayoutData): void {
  e.draft = e.saved && sameLayout(data, e.saved)
    ? null
    : cloneLayout(data)
}
