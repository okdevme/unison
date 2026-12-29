/** Pieces of the formats browsers take for `SourceBuffer`, with nothing to see in them. */

export function bytes(...parts: (number[] | Uint8Array | string)[]) {
  return new Uint8Array(parts.flatMap(part => typeof part === 'string'
    ? [...part].map(c => c.charCodeAt(0))
    : [...part]))
}

export function box(type: string, content: number | Uint8Array = 0) {
  const data = typeof content === 'number'
    ? new Uint8Array(content).fill(0x41)
    : content
  const size = 8 + data.length
  return bytes([
    size >> 24,
    size >> 16,
    size >> 8,
    size,
  ].map(n => n & 0xFF), type, data)
}

export function el(id: number[], content: number | Uint8Array, unknown = false) {
  const data = typeof content === 'number'
    ? Array.from<number>({ length: content }).fill(0x42)
    : [...content]
  return bytes(id, unknown
    ? [
        0x01,
        0xFF,
        0xFF,
        0xFF,
        0xFF,
        0xFF,
        0xFF,
        0xFF,
      ]
    : [0x40 | (data.length >> 8), data.length & 0xFF], data)
}

export const INIT = bytes(box('ftyp', 20), box('moov', 700))
export const FRAGMENT = bytes(box('moof', 100), box('mdat', 5000))
