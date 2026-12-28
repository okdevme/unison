import type { Layout, LayoutData } from '@/core/layout/layout'
import { describe, expect, it } from 'vitest'
import { LayoutLibrary } from '@/player/store/library'

const full = { x: 0, y: 0, w: 1, h: 1 }
const corner = { x: 0.6, y: 0.6, w: 0.3, h: 0.3 }

function layout(id: string, name: string, slots = [
  { id: `${id}-1`, rect: full },
]): Layout {
  return {
    id,
    name,
    aspect: { w: 16, h: 9 },
    slots,
  }
}

function make(stored: Layout[] = [
  layout('pip', 'PiP'),
]) {
  const saves: Layout[][] = []
  let n = 0
  const library = new LayoutLibrary(stored, {
    save: l => saves.push(l),
    id: () => `new-${++n}`,
  })
  return { library, saves }
}

function moved(data: LayoutData): LayoutData {
  return {
    ...data,
    slots: data.slots.map(s => ({ ...s, rect: corner })),
  }
}

describe('layout library', () => {
  it('keeps changes unsaved until saved, then writes all saved layouts', () => {
    const { library, saves } = make()
    library.edit('pip', moved(library.data('pip')!))
    expect(library.pending('pip')).toBe('changed')
    expect(library.hasPending).toBe(true)
    expect(saves).toHaveLength(0)

    library.save('pip')
    expect(library.pending('pip')).toBeNull()
    expect(saves.at(-1)).toEqual([
      {
        ...layout('pip', 'PiP'),
        slots: [
          { id: 'pip-1', rect: corner },
        ],
      },
    ])
  })

  it('undo back to the saved state leaves nothing pending, redo brings the change back', () => {
    const { library } = make()
    library.edit('pip', moved(library.data('pip')!))
    library.undo('pip')
    expect(library.pending('pip')).toBeNull()
    expect(library.canRedo('pip')).toBe(true)
    library.redo('pip')
    expect(library.data('pip')!.slots[0].rect).toEqual(corner)
  })

  it('a new layout is pending until saved under a name', () => {
    const { library, saves } = make()
    const id = library.create(layout('x', 'Untitled'))
    expect(library.pending(id)).toBe('new')
    expect(library.saveAs(id, 'Grid')).toBe(id)
    expect(library.pending(id)).toBeNull()
    expect(saves.at(-1)!.map(l => l.name)).toEqual(['PiP', 'Grid'])
  })

  it('save as of a changed layout keeps the original and moves the changes to a copy after it', () => {
    const { library } = make([
      layout('pip', 'PiP'),
      layout('grid', 'Grid'),
    ])
    library.edit('pip', moved(library.data('pip')!))
    const copy = library.saveAs('pip', 'PiP 2')
    expect(library.pending('pip')).toBeNull()
    expect(library.data('pip')!.slots[0].rect).toEqual(full)
    expect(library.data(copy)!.slots[0].rect).toEqual(corner)
    expect(library.entries.map(e => e.id)).toEqual(['pip', copy, 'grid'])
  })

  it('discarding can be undone', () => {
    const { library } = make()
    library.edit('pip', moved(library.data('pip')!))
    library.discard('pip')
    expect(library.pending('pip')).toBeNull()
    library.undo('pip')
    expect(library.pending('pip')).toBe('changed')
  })

  it('renaming saves the name but keeps other changes pending', () => {
    const { library, saves } = make()
    library.edit('pip', moved(library.data('pip')!))
    library.rename('pip', 'Corner')
    expect(saves.at(-1)![0]).toMatchObject({
      name: 'Corner',
      slots: [
        { rect: full },
      ],
    })
    expect(library.data('pip')).toMatchObject({
      name: 'Corner',
      slots: [
        { rect: corner },
      ],
    })
    expect(library.pending('pip')).toBe('changed')
    library.undo('pip')
    expect(library.pending('pip')).toBeNull()
  })

  it('duplicates as a saved copy with a free name', () => {
    const { library } = make()
    const copy = library.duplicate('pip')!
    expect(library.data(copy)!.name).toBe('PiP copy')
    expect(library.pending(copy)).toBeNull()
    expect(library.data(copy)!.slots).toEqual(library.data('pip')!.slots)
  })

  it('takes saved layouts from another tab and keeps local changes', () => {
    const { library } = make([
      layout('pip', 'PiP'),
      layout('grid', 'Grid'),
    ])
    library.edit('grid', moved(library.data('grid')!))
    library.sync([
      layout('pip', 'Renamed'),
      layout('solo', 'Solo'),
    ])
    expect(library.entries.map(e => e.id)).toEqual(['pip', 'solo', 'grid'])
    expect(library.data('pip')!.name).toBe('Renamed')
    expect(library.pending('grid')).toBe('new')
  })

  it('hands over drafts and history to another library, which takes in layouts saved since', () => {
    const { library: from } = make()
    from.edit('pip', moved(from.data('pip')!))
    const fresh = from.create({
      name: 'Untitled',
      aspect: { w: 4, h: 3 },
      slots: [],
    })

    const { library: to, saves } = make([])
    to.restore(from.snapshot())
    to.sync([
      layout('pip', 'PiP'),
      layout('wide', 'Wide'),
    ])

    expect(to.pending('pip')).toBe('changed')
    expect(to.pending(fresh)).toBe('new')
    expect(to.entries.map(e => e.id)).toEqual(['pip', 'wide', fresh])
    to.undo('pip')
    expect(to.pending('pip')).toBeNull()
    expect(saves).toHaveLength(0)
  })

  it('a snapshot is a copy: later changes don\'t reach it', () => {
    const { library } = make()
    const snapshot = library.snapshot()
    library.edit('pip', moved(library.data('pip')!))
    expect(snapshot[0].draft).toBeNull()
    expect(snapshot[0].past).toEqual([])
  })
})
