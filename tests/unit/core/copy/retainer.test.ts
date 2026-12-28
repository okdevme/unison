import type { CopyOp } from '@/core/copy/protocol'
import type { Ranges } from '@/core/copy/retainer'
import { describe, expect, it } from 'vitest'
import { Retainer } from '@/core/copy/retainer'
import { box, bytes, FRAGMENT, INIT } from '../../helpers/media'

const TYPE = 'video/mp4; codecs="av01.0.13M.08"'
const WHOLE = { offset: 0, from: 0, to: Infinity }

/** An initialization segment for pictures of that size. */
function initFor(width: number, height: number) {
  const size = [
    width >> 8,
    width & 0xFF,
    0,
    0,
    height >> 8,
    height & 0xFF,
    0,
    0,
  ]
  return bytes(box('ftyp', 20), box('moov', box('trak', box('tkhd', bytes(new Uint8Array(76), size)))))
}

/** A page that appends segments of 5 s one after the other, each at once. */
function page(retainer: Retainer, init: Uint8Array = INIT, fragment = FRAGMENT) {
  let end = 0
  const buffered = (): Ranges => end
    ? [
        [0, end],
      ]
    : []
  retainer.append(init, WHOLE, [], 0)
  return {
    buffered,
    append(count: number, time = 0) {
      for (let i = 0; i < count; i++) {
        retainer.append(fragment, WHOLE, buffered(), time)
        end += 5
      }
    },
  }
}

function lengths(ops: CopyOp[]) {
  return ops.map(op => op.op === 'append'
    ? op.data.byteLength
    : op.op)
}

describe('retainer', () => {
  it('has a copy begin with what the page appended', () => {
    const retainer = new Retainer(TYPE)
    expect(retainer.ready).toBe(false)
    page(retainer).append(2)
    expect(retainer.ready).toBe(true)
    const ops = retainer.replay()
    expect(ops[0]).toEqual({ op: 'source', type: TYPE })
    expect(lengths(ops)).toEqual([
      'source',
      INIT.length,
      FRAGMENT.length,
      FRAGMENT.length,
    ])
  })

  it('hands out copies: their bytes are moved to the player', () => {
    const retainer = new Retainer(TYPE)
    page(retainer).append(1)
    const [, , first] = retainer.replay()
    const [, , second] = retainer.replay()
    expect(first).toEqual(second)
    expect((first as { data: ArrayBuffer }).data).not.toBe((second as { data: ArrayBuffer }).data)
  })

  it('lets go of what is far behind the video', () => {
    const retainer = new Retainer(TYPE)
    const { append, buffered } = page(retainer)
    append(4)
    append(1, 18)
    // From 0 to 5 s, more than 10 s behind.
    expect(lengths(retainer.replay())).toHaveLength(6)
    expect(retainer.follows(2, buffered())).toBe(false)
    expect(retainer.follows(6, buffered())).toBe(true)
    expect(retainer.follows(24, buffered())).toBe(true)
  })

  it('follows a video that waits for what comes next', () => {
    const retainer = new Retainer(TYPE)
    const { append, buffered } = page(retainer)
    expect(retainer.follows(0, [])).toBe(true)
    append(1)
    expect(retainer.follows(100, buffered())).toBe(true)
  })

  it('can\'t follow a video that plays what was appended before', () => {
    const retainer = new Retainer(TYPE)
    expect(retainer.follows(3, [
      [0, 20],
    ])).toBe(false)
  })

  it('keeps little of small pictures, and the latest at least', () => {
    const fragment = bytes(box('moof', 100), box('mdat', 3 << 20))
    const small = new Retainer(TYPE)
    page(small, initFor(1920, 1080), fragment).append(6)
    expect(lengths(small.replay())).toHaveLength(4)
    const large = new Retainer(TYPE)
    page(large, initFor(3840, 2160), fragment).append(6)
    expect(lengths(large.replay())).toHaveLength(8)
    const huge = new Retainer(TYPE)
    page(huge, initFor(1920, 1080), bytes(box('moof', 100), box('mdat', 9 << 20))).append(2)
    expect(lengths(huge.replay())).toHaveLength(3)
  })

  it('keeps nothing of protected videos', () => {
    const retainer = new Retainer(TYPE)
    const { append, buffered } = page(retainer, bytes(box('ftyp', 20), box('moov', box('pssh', 40))))
    append(2)
    expect(retainer.protected).toBe(true)
    expect(retainer.ready).toBe(false)
    expect(retainer.follows(1, buffered())).toBe(false)
  })

  it('goes from one quality to another with its type', () => {
    const retainer = new Retainer(TYPE)
    const { append } = page(retainer)
    append(1)
    const other = 'video/mp4; codecs="avc1.640034"'
    retainer.note({ op: 'type', type: other })
    retainer.append(initFor(1280, 720), WHOLE, [
      [0, 5],
    ], 0)
    append(1)
    expect(lengths(retainer.replay())).toEqual([
      'source',
      INIT.length,
      FRAGMENT.length,
      'type',
      initFor(1280, 720).length,
      FRAGMENT.length,
    ])
    // Once the first is gone, the copy begins with the other.
    append(3, 0)
    append(1, 24)
    expect(retainer.replay()[0]).toEqual({ op: 'source', type: other })
    expect(lengths(retainer.replay())[1]).toBe(initFor(1280, 720).length)
  })
})
