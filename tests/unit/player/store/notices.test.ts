import type { ParticipantView } from '@/core/protocol'
import type { Mirror } from '@/player/pictures/mirror'
import { describe, expect, it } from 'vitest'
import { tileNotice } from '@/player/store/notices'

const video = (patch: Partial<ParticipantView>) => ({ status: 'synced', tabId: 1, ...patch }) as ParticipantView
function mirror(patch: Partial<Mirror> = {}) {
  return ({
    stream: {},
    issue: null,
    frozen: false,
    ...patch,
  }) as Mirror
}

describe('tileNotice', () => {
  it('is none while the picture shows', () => {
    expect(tileNotice(video({}), mirror(), false)).toBeNull()
    expect(tileNotice(video({}), undefined, true)).toBeNull()
  })

  it('tells what keeps the picture from showing', () => {
    expect(tileNotice(video({ status: 'disconnected', tabId: null }), mirror(), false)).toBe('closed')
    expect(tileNotice(video({ status: 'disconnected' }), mirror(), false)).toBe('reconnecting')
    expect(tileNotice(video({}), mirror({ issue: 'cross-origin' }), false)).toBe('cross-origin')
    expect(tileNotice(video({}), mirror({ frozen: true }), false)).toBe('frozen')
    expect(tileNotice(video({}), mirror({ stream: null }), false)).toBe('connecting')
  })

  it('asks for the click a video needs, wherever the video is shown', () => {
    const blocked = video({ status: 'blocked' })
    expect(tileNotice(blocked, mirror(), false)).toBe('blocked')
    expect(tileNotice(blocked, mirror({ stream: null }), false)).toBe('blocked')
    expect(tileNotice(blocked, undefined, true)).toBe('blocked')
    // It can only be played in its tab anyway.
    expect(tileNotice(blocked, mirror({ issue: 'protected' }), false)).toBe('protected')
  })
})
