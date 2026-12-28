import type { RawFrame } from '@/content/mirror/frame-relay'
import type { PackedCanvas } from '@/player/pictures/worker/packed'
import { describe, expect, it } from 'vitest'
import { rawLayout } from '@/core/pictures/encoding'
import { PackedFrame, Uploads } from '@/player/pictures/worker/packed'

/** A canvas whose WebGL only counts its textures. */
function fakeCanvas() {
  const textures = new Set<object>()
  const gl = new Proxy({
    createTexture: () => {
      const texture = {}
      textures.add(texture)
      return texture
    },
    deleteTexture: (texture: object) => textures.delete(texture),
  }, {
    get: (target, name) => Reflect.get(target, name) ?? (() => {}),
  })
  return {
    textures,
    target: {
      gl,
      formats: ['i420'],
    } as unknown as PackedCanvas,
  }
}

function rawFrame(timestamp: number): RawFrame {
  const size = { width: 4, height: 4 }
  return {
    ...size,
    format: 'i420',
    timestamp,
    data: new ArrayBuffer(rawLayout('i420', size).bytes),
  }
}

describe('packed frames', () => {
  it('have textures for all frames the painter keeps waiting', () => {
    const { target } = fakeCanvas()
    const uploads = new Uploads(target)
    const frames = Array.from({ length: 9 }, (_, i) => new PackedFrame(rawFrame(i), { uploads }))
    expect(frames.map(frame => frame.upload())).not.toContain(null)
  })

  it('use the textures of earlier frames again', () => {
    const { target, textures } = fakeCanvas()
    const uploads = new Uploads(target)
    const waiting: PackedFrame[] = []
    for (let i = 0; i < 100; i++) {
      const frame = new PackedFrame(rawFrame(i), { uploads })
      expect(frame.upload()).not.toBeNull()
      waiting.push(frame)
      if (waiting.length > 6)
        waiting.shift()!.close()
    }
    // Three planes each.
    expect(textures.size).toBe(7 * 3)
    for (const frame of waiting)
      frame.close()
    uploads.close()
    expect(textures.size).toBe(0)
  })
})
