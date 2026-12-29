import { describe, expect, it } from 'vitest'
import { describeInit, SegmentScanner } from '@/core/copy/segments'
import { box, bytes, el, FRAGMENT, INIT } from '../../helpers/media'

const EBML = el([0x1A, 0x45, 0xDF, 0xA3], 30)
const INFO = el([0x15, 0x49, 0xA9, 0x66], 40)
const TRACKS = el([0x16, 0x54, 0xAE, 0x6B], 90)
const CUES = el([0x1C, 0x53, 0xBB, 0x6B], 60)
const CLUSTER = el([0x1F, 0x43, 0xB6, 0x75], 4000)
const WEBM_INIT = bytes(EBML, [
  0x18,
  0x53,
  0x80,
  0x67,
  0x01,
  0xFF,
  0xFF,
  0xFF,
  0xFF,
  0xFF,
  0xFF,
  0xFF,
], INFO, TRACKS)

/** Feeds `stream` in pieces of `size` bytes; returns where in it segments could be begun with. */
function scan(stream: Uint8Array, size: number) {
  const scanner = new SegmentScanner()
  const starts: number[] = []
  for (let at = 0; at < stream.length; at += size) {
    const start = scanner.feed(stream.subarray(at, at + size))
    if (start >= 0)
      starts.push(at + start)
  }
  return { scanner, starts }
}

describe('segment scanner', () => {
  it('keeps the initialization segment of MP4 and finds the first fragment after it', () => {
    const { scanner, starts } = scan(bytes(INIT, FRAGMENT, FRAGMENT), 1e6)
    expect(scanner.init).toEqual(INIT)
    expect(starts).toEqual([INIT.length])
  })

  it('follows MP4 cut into pieces anywhere', () => {
    const stream = bytes(INIT, FRAGMENT, FRAGMENT, FRAGMENT)
    const all = [0, 1, 2].map(i => INIT.length + i * FRAGMENT.length)
    for (const size of [1000, 777, 64, 33]) {
      const { scanner, starts } = scan(stream, size)
      expect(scanner.init).toEqual(INIT)
      // Those whose header was cut in two are left out.
      expect(starts.length).toBeGreaterThan(0)
      expect(all).toEqual(expect.arrayContaining(starts))
    }
  })

  it('begins a segment with what comes before its data', () => {
    const { starts } = scan(bytes(INIT, box('styp', 16), box('sidx', 44), FRAGMENT), 1e6)
    expect(starts).toEqual([INIT.length])
  })

  it('takes the next initialization segment, wherever it was', () => {
    const scanner = new SegmentScanner()
    scanner.feed(INIT)
    scanner.feed(FRAGMENT.subarray(0, 300))
    const other = bytes(box('ftyp', 20), box('moov', 300))
    expect(scanner.feed(bytes(other, FRAGMENT))).toBe(other.length)
    expect(scanner.init).toEqual(other)
  })

  it('begins anew after an abort', () => {
    const scanner = new SegmentScanner()
    scanner.feed(INIT)
    scanner.feed(FRAGMENT.subarray(0, 300))
    scanner.reset()
    expect(scanner.feed(FRAGMENT)).toBe(0)
  })

  it('waits for an initialization segment when it can\'t follow', () => {
    const scanner = new SegmentScanner()
    expect(scanner.feed(bytes([
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
    ]))).toBe(-1)
    expect(scanner.feed(FRAGMENT)).toBe(-1)
    expect(scanner.feed(bytes(INIT, FRAGMENT))).toBe(INIT.length)
  })

  it('keeps the initialization segment of WebM up to its tracks and finds the clusters', () => {
    const stream = bytes(WEBM_INIT, CUES, CLUSTER, CLUSTER)
    const first = WEBM_INIT.length + CUES.length
    expect(scan(stream, 1e6).starts).toEqual([first])
    for (const size of [1000, 333, 11]) {
      const { scanner, starts } = scan(stream, size)
      expect(scanner.init).toEqual(WEBM_INIT)
      expect([first, first + CLUSTER.length]).toEqual(expect.arrayContaining(starts))
    }
  })

  it('finds clusters whose size isn\'t told', () => {
    const cluster = el([0x1F, 0x43, 0xB6, 0x75], el([0xA3], 500), true)
    const { starts } = scan(bytes(WEBM_INIT, cluster, cluster), WEBM_INIT.length)
    expect(starts[0]).toBe(WEBM_INIT.length)
  })

  it('tells the size of the picture and whether it is protected', () => {
    const size = [
      2560,
      0,
      1440,
      0,
    ].flatMap(n => [n >> 8, n & 0xFF])
    const track = bytes(new Uint8Array(76), size)
    expect(describeInit(bytes(box('ftyp', 20), box('moov', box('trak', box('tkhd', track)))))).toEqual({ pixels: 2560 * 1440, protected: false })
    expect(describeInit(bytes(box('ftyp', 20), box('moov', bytes(box('trak', box('tkhd', track)), box('pssh', 40)))))).toEqual({ pixels: 2560 * 1440, protected: true })
    const webm = (...more: Uint8Array[]) => bytes(EBML, el([0x16, 0x54, 0xAE, 0x6B], el([0xAE], bytes(el([0xD7], 1), el([0xE0], bytes(el([0xB0], bytes([0x0F, 0x00])), el([0xBA], bytes([0x08, 0x70])))), ...more))))
    expect(describeInit(webm())).toEqual({ pixels: 3840 * 2160, protected: false })
    expect(describeInit(webm(el([0x6D, 0x80], el([0x62, 0x40], el([0x50, 0x35], 12)))))).toEqual({ pixels: 3840 * 2160, protected: true })
  })
})
