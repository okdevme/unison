/** Player layouts, saved and drafts. */
import type { Aspect, Rect } from './geometry'

export interface Slot {
  id: string
  rect: Rect
}

export interface LayoutData {
  name: string
  aspect: Aspect
  /** Bottom-most first: a slot covers the ones before it. */
  slots: Slot[]
}

/** A saved or new layout with its unsaved changes and undo history (see `LayoutLibrary`). */
export interface LayoutEntry {
  id: string
  /** Last saved version, null while the layout was never saved. */
  saved: LayoutData | null
  /** State with unsaved changes, null when there are none. */
  draft: LayoutData | null
  past: LayoutData[]
  future: LayoutData[]
}

export interface Layout extends LayoutData {
  id: string
}
