import type { Layout } from '@/core/layout/layout'
import { beforeEach, describe, expect, it } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { loadLayouts, watchLayouts } from '@/player/store/storage'

function oversized(): Layout {
  return {
    id: 'large',
    name: 'Large',
    aspect: { w: 16, h: 9 },
    slots: Array.from({ length: 12 }, (_, i) => ({
      id: `slot-${i}`,
      rect: { x: 0, y: 0, w: 1, h: 1 },
    })),
  }
}

beforeEach(() => fakeBrowser.reset())

describe('player layout storage', () => {
  it('loads only the first ten slots without rewriting an older oversized layout', async () => {
    const layout = oversized()
    await browser.storage.local.set({
      'unison:layouts': [layout],
    })

    expect(await loadLayouts()).toEqual([
      {
        ...layout,
        slots: layout.slots.slice(0, 10),
      },
    ])
    expect((await browser.storage.local.get('unison:layouts'))['unison:layouts']).toEqual([layout])
  })

  it('also limits layouts received from another player tab', async () => {
    let received: Layout[] = []
    const stop = watchLayouts(layouts => (received = layouts))
    try {
      const layout = oversized()
      await browser.storage.local.set({
        'unison:layouts': [layout],
      })
      expect(received).toEqual([
        {
          ...layout,
          slots: layout.slots.slice(0, 10),
        },
      ])
    }
    finally {
      stop()
    }
  })
})
