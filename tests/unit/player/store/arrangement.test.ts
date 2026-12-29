import type { LayoutData } from '@/core/layout/types'
import type { ParticipantView } from '@/core/protocol'
import { describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref } from 'vue'
import { MAX_SLOTS } from '@/core/layout/slots'
import { AUTO, createArrangement } from '@/player/store/arrangement'
import { LayoutLibrary } from '@/player/store/library'

const full = { x: 0, y: 0, w: 1, h: 1 }
const corner = { x: 0.6, y: 0.6, w: 0.3, h: 0.3 }

/** An arrangement of the videos `ids`, with one saved layout of two slots, "pip". */
function make(ids: string[]) {
  const videos = ref(ids)
  const inactive = ref<string[]>([])
  const collapsed = ref(false)
  const remember = vi.fn()
  let n = 0
  const library = reactive(new LayoutLibrary([
    {
      id: 'pip',
      name: 'PiP',
      aspect: { w: 16, h: 9 },
      slots: [
        { id: 'big', rect: full },
        { id: 'small', rect: corner },
      ],
    },
  ], {
    save: () => {},
    id: () => `new-${++n}`,
  })) as unknown as LayoutLibrary
  const arrangement = createArrangement({
    library,
    byId: computed(() => new Map(videos.value.map(id => [
      id,
      { id } as ParticipantView,
    ]))),
    stage: ref({ w: 1600, h: 900 }),
    collapsed: () => collapsed.value,
    pictureRatio: () => 16 / 9,
    inactive: id => inactive.value.includes(id),
    remember,
  })
  arrangement.order.value = [...ids]
  /** Which video each slot shows. */
  const shown = () => arrangement.slots.value.map(s => s.participant?.id ?? null)
  return {
    ...arrangement,
    library,
    videos,
    inactive,
    collapsed,
    remember,
    shown,
  }
}

describe('arrangement', () => {
  it('auto shows every video, and leaves out hidden and inactive ones while collapsed', () => {
    const a = make(['a', 'b', 'c'])
    a.toggleHidden('b')
    a.inactive.value = ['c']
    expect(a.shown()).toEqual(['a', 'b', 'c'])
    expect(a.slots.value.map(s => s.hidden)).toEqual([false, true, false])
    a.collapsed.value = true
    expect(a.shown()).toEqual(['a'])
    a.toggleHidden('b')
    expect(a.shown()).toEqual(['a', 'b'])
  })

  it('switches between Auto and the layout shown before', () => {
    const a = make(['a', 'b'])
    a.select('pip')
    expect(a.isAuto.value).toBe(false)
    a.toggleAuto()
    expect(a.selected.value).toBe(AUTO)
    a.toggleAuto()
    expect(a.selected.value).toBe('pip')
    expect(a.remember.mock.calls).toEqual([
      ['pip'],
      [AUTO],
      ['pip'],
    ])
    a.select('gone')
    expect(a.selected.value).toBe('pip')
  })

  it('changing Auto starts a new layout from it, with the videos in their places', () => {
    const a = make(['a', 'b'])
    a.setRect(`${AUTO}:b`, corner)
    expect(a.isAuto.value).toBe(false)
    expect(a.pending.value).toBe('new')
    expect(a.shown()).toEqual(['a', 'b'])
    expect(a.layout.value.slots[1].rect).toEqual(corner)
  })

  it('a new layout made from a collapsed Auto keeps the videos it leaves out', () => {
    const a = make(['a', 'b', 'c'])
    a.inactive.value = ['b']
    a.collapsed.value = true
    a.setName('Mine')
    expect(a.shown()).toEqual(['a', 'b', 'c'])
    expect(a.layout.value.name).toBe('Mine')
  })

  it('videos move along with their slots, through undo and redo as well', () => {
    const a = make(['a', 'b'])
    a.select('pip')
    a.reorderSlots('small', 'big')
    expect(a.layout.value.slots.map(s => s.id)).toEqual(['small', 'big'])
    expect(a.shown()).toEqual(['b', 'a'])
    a.undo()
    expect(a.shown()).toEqual(['a', 'b'])
    expect([a.canUndo.value, a.canRedo.value]).toEqual([false, true])
    a.redo()
    expect(a.shown()).toEqual(['b', 'a'])
  })

  it('the video of a removed slot stays without one, until it is shown in a slot of its own', () => {
    const a = make(['a', 'b'])
    a.select('pip')
    a.removeSlot('small')
    expect(a.shown()).toEqual(['a'])
    expect(a.rows.value.map(r => [r.slot?.id ?? null, r.participant?.id])).toEqual([
      ['big', 'a'],
      [null, 'b'],
    ])
    expect(a.canShowVideo('b')).toBe(true)
    a.showVideo('b')
    expect(a.shown()).toEqual(['a', 'b'])
  })

  it('swaps videos, also into an empty slot', () => {
    const a = make(['a'])
    a.select('pip')
    a.swapVideos(0, 1)
    expect(a.shown()).toEqual([null, 'a'])
  })

  it('keeps videos in their slots when a layout is replaced as a whole', () => {
    const a = make(['a', 'b'])
    a.select('pip')
    const before = a.layout.value
    const after: LayoutData = {
      ...before,
      slots: before.slots.toReversed(),
    }
    a.library.edit('pip', after)
    a.keepVideos(before, after)
    expect(a.shown()).toEqual(['b', 'a'])
  })

  it('adds no slots beyond the most a layout can have', () => {
    const a = make(['a'])
    a.select('pip')
    for (let i = 0; i < MAX_SLOTS + 2; i++)
      a.addSlot()
    expect(a.layout.value.slots).toHaveLength(MAX_SLOTS)
    expect(a.canAddSlot.value).toBe(false)
  })
})
