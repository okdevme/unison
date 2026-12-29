import type { Arrangement } from './arrangement'
import type { Dialogs } from './dialogs'
import type { LayoutLibrary } from './library'
import { copyName, untitledName } from '@/core/layout/names'
import { AUTO } from './arrangement'

export interface LayoutActionsHost {
  library: LayoutLibrary
  dialogs: Dialogs
  arrangement: Arrangement
  /** Remember a layout as the one picked last. */
  remember: (id: string) => void
}

/** What the menus of layouts offer: saving, renaming, deleting and so on, asking first where needed. */
export function createLayoutActions({ library, dialogs, arrangement, remember }: LayoutActionsHost) {
  const { selected, previous, auto, autoFor, fromAuto, editable, select, keepVideos } = arrangement

  async function saveAs(id = selected.value) {
    const fromAutoLayout = id === AUTO || !library.get(id)
    const data = fromAutoLayout
      ? auto.value
      : library.data(id)!
    const suggested = fromAutoLayout || library.pending(id) === 'new'
      ? data.name
      : copyName(data.name, library.names)
    const name = await dialogs.askName({
      title: 'Save layout as',
      value: fromAutoLayout
        ? untitledName(library.names)
        : suggested,
      action: 'Save',
    })
    if (!name)
      return
    const source = fromAutoLayout
      ? editable()
      : id
    const saved = library.saveAs(source, name)
    selected.value = saved
    remember(saved)
  }

  function save(id = selected.value) {
    if (id === AUTO || !library.get(id))
      return
    if (library.pending(id) === 'new')
      return void saveAs(id)
    library.save(id)
  }

  async function discard(id = selected.value) {
    const data = library.data(id)
    if (!data || library.pending(id) !== 'changed')
      return
    const ok = await dialogs.ask({
      title: 'Discard changes?',
      description: `Unsaved changes to “${data.name}” will be lost.`,
      action: 'Discard',
    })
    if (!ok)
      return
    library.discard(id)
    if (id === selected.value)
      keepVideos(data, library.data(id)!)
  }

  async function rename(id = selected.value) {
    const data = library.data(id)
    if (!data)
      return
    const name = await dialogs.askName({ title: 'Rename layout', value: data.name, action: 'Rename' })
    if (!name)
      return
    library.rename(id, name)
    if (id === selected.value)
      remember(id)
  }

  function duplicate(id = selected.value) {
    const copy = library.duplicate(id)
    if (copy)
      select(copy)
  }

  /** The automatic layout of the current videos as a new layout shaped like the screen. */
  function createLayout() {
    const id = library.create(fromAuto(autoFor({ w: screen.width, h: screen.height })))
    selected.value = id
  }

  async function removeLayout(id = selected.value) {
    const data = library.data(id)
    if (!data)
      return
    const ok = await dialogs.ask({
      title: 'Delete layout?',
      description: `“${data.name}” will be deleted.`,
      action: 'Delete',
    })
    if (!ok)
      return
    if (id === selected.value)
      select(AUTO)
    if (previous.value === id)
      previous.value = null
    library.remove(id)
  }

  function moveLayout(from: number, to: number) {
    library.move(from, to)
  }

  return {
    save,
    saveAs,
    discard,
    rename,
    duplicate,
    createLayout,
    removeLayout,
    moveLayout,
  }
}
