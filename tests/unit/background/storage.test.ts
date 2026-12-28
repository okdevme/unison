import { describe, expect, it } from 'vitest'
import { restoreAfterRestart } from '@/background/storage'

describe('restoreAfterRestart', () => {
  it('pauses where playback stopped and forgets tab ids', () => {
    const restored = restoreAfterRestart({
      savedAt: 10_000,
      session: {
        phase: 'playing',
        clock: { time: 50, wall: 4_000, rate: 1 },
        participants: [
          {
            id: 'a',
            role: 'anchor',
            tabId: 7,
            frameId: 0,
            candidateId: 'v1',
            urlKey: 'k',
            url: 'u',
            title: 't',
            duration: 100,
            offset: 0,
          },
        ],
      },
    })
    expect(restored.phase).toBe('paused')
    expect(restored.clock.time).toBe(56)
    expect(restored.participants[0]).toMatchObject({ tabId: null, candidateId: null, offset: 0 })
  })
})
