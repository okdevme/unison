import type { SavedOffsets } from '@/background/offsets'
import type { ParticipantRecord } from '@/core/types'
import { describe, expect, it } from 'vitest'
import { MAX_PAIRS, OffsetMemory } from '@/background/offsets'

function participant(id: string, role: ParticipantRecord['role'], offset: number | null): ParticipantRecord {
  return {
    id,
    role,
    offset,
    tabId: 1,
    frameId: 0,
    candidateId: 'c',
    urlKey: id,
    url: id,
    title: id,
    duration: 600,
  }
}

function memory(entries: SavedOffsets = {}) {
  const saves: SavedOffsets[] = []
  let now = 0
  const m = new OffsetMemory(entries, e => saves.push(e), () => ++now)
  return { m, saves }
}

describe('offsetMemory', () => {
  it('remembers follower offsets per main video pair', () => {
    const { m, saves } = memory()
    m.remember([
      participant('a', 'anchor', 0),
      participant('f', 'follower', 30),
      participant('g', 'follower', null),
    ])
    expect(m.get('a', 'f')).toBe(30)
    expect(m.get('a', 'g')).toBeNull()
    expect(m.get('b', 'f')).toBeNull()
    expect(saves).toHaveLength(1)
  })

  it('writes only when an offset changed', () => {
    const { m, saves } = memory()
    const session = [
      participant('a', 'anchor', 0),
      participant('f', 'follower', 30),
    ]
    m.remember(session)
    m.remember(session)
    expect(saves).toHaveLength(1)
    session[1].offset = 31
    m.remember(session)
    expect(saves).toHaveLength(2)
    expect(m.get('a', 'f')).toBe(31)
  })

  it('forgets cleared pairs', () => {
    const { m, saves } = memory()
    m.remember([
      participant('a', 'anchor', 0),
      participant('f', 'follower', 30),
    ])
    m.forget('a', 'f')
    expect(m.get('a', 'f')).toBeNull()
    expect(Object.keys(saves.at(-1)!)).toHaveLength(0)
  })

  it('ignores videos without a URL key', () => {
    const { m, saves } = memory()
    m.remember([
      participant('a', 'anchor', 0),
      participant('', 'follower', 30),
    ])
    expect(saves).toHaveLength(0)
  })

  it('drops the oldest pairs beyond the limit', () => {
    const entries: SavedOffsets = {}
    for (let i = 0; i < MAX_PAIRS; i++) entries[JSON.stringify(['a', `old${i}`])] = { offset: i, savedAt: -MAX_PAIRS + i }
    const { m, saves } = memory(entries)
    m.remember([
      participant('a', 'anchor', 0),
      participant('f', 'follower', 30),
    ])
    expect(Object.keys(saves.at(-1)!)).toHaveLength(MAX_PAIRS)
    expect(m.get('a', 'old0')).toBeNull()
    expect(m.get('a', 'old1')).toBe(1)
    expect(m.get('a', 'f')).toBe(30)
  })
})
