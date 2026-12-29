import type { UiClient } from '@/background/clients'
import type { ParticipantRecord } from '@/core/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Highlights } from '@/background/highlights'

const sent = vi.hoisted(() => [] as unknown[])
vi.mock('@/background/tabs', () => ({
  sendToFrame: (tabId: number, frameId: number, message: { candidateId: string | null }) =>
    sent.push([tabId, frameId, message.candidateId]),
}))

const popup = {} as UiClient
const panel = {} as UiClient
const video = {
  id: 'a',
  tabId: 1,
  frameId: 2,
  candidateId: 'c',
} as ParticipantRecord

describe('highlights', () => {
  let highlights: Highlights
  beforeEach(() => {
    sent.length = 0
    highlights = new Highlights()
  })

  it('outlines one video at a time', () => {
    highlights.outline(1, 0, 'x')
    highlights.outline(2, 0, 'y')
    highlights.outline(2, 0, null)
    highlights.clear()
    expect(sent).toEqual([
      [1, 0, 'x'],
      [1, 0, null],
      [2, 0, 'y'],
      [2, 0, null],
    ])
  })

  it('outlines a hovered video only while it is connected', () => {
    highlights.hover(popup, video, false)
    expect(highlights.participantId).toBe('a')
    expect(sent).toEqual([])
    highlights.hover(popup, video, true)
    expect(sent).toEqual([
      [1, 2, 'c'],
    ])
    highlights.hover(popup, undefined, false)
    expect(highlights.participantId).toBeNull()
    expect(sent.at(-1)).toEqual([1, 2, null])
  })

  it('forgets the hover when its own UI closes, not another one', () => {
    highlights.hover(popup, video, true)
    expect(highlights.clientClosed(panel)).toBe(false)
    expect(highlights.participantId).toBe('a')
    expect(highlights.clientClosed(popup)).toBe(true)
    expect(highlights.participantId).toBeNull()
  })

  it('ends with the video, and when another tab is shown', () => {
    highlights.hover(popup, video, true)
    highlights.tabActivated(1)
    expect(sent).toHaveLength(1)
    highlights.tabActivated(3)
    expect(sent.at(-1)).toEqual([1, 2, null])
    highlights.participantRemoved('b')
    expect(highlights.participantId).toBe('a')
    highlights.participantRemoved('a')
    expect(highlights.participantId).toBeNull()
  })

  it('sends nothing to a tab that is gone', () => {
    highlights.outline(1, 0, 'x')
    highlights.tabRemoved(1)
    highlights.clear()
    expect(sent).toEqual([
      [1, 0, 'x'],
    ])
  })
})
