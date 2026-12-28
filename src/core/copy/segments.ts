const EBML = 0x1A45DFA3
const SEGMENT = 0x18538067
const CLUSTER = 0x1F43B675
const TRACKS = 0x1654AE6B
/** On the way from the tracks to the size of the picture, and that of protected ones. */
const TRACK_ENTRY = 0xAE
const VIDEO = 0xE0
const PIXEL_WIDTH = 0xB0
const PIXEL_HEIGHT = 0xBA
const ENCODINGS = 0x6D80
const ENCODING = 0x6240
const ENCRYPTION = 0x5035
const ENTERED = new Set([
  SEGMENT,
  TRACKS,
  TRACK_ENTRY,
  VIDEO,
  ENCODINGS,
  ENCODING,
])

/** Boxes of MP4 that come before the data of a segment; it begins with the first of them. */
const SEGMENT_BOXES = new Set([
  'styp',
  'sidx',
  'ssix',
  'emsg',
  'prft',
  'moof',
])

/** An initialization segment is a few kilobytes: whatever goes on for longer without its end isn't understood. */
const MAX_INIT = 1 << 20
/** The longest header of a box or an element. */
const MAX_HEADER = 16

/** What a part of the stream is: its header's length, its size after that (Infinity: not known), and its kind. */
interface Part {
  header: number
  size: number
  /**
   * `init`: belongs to the initialization segment, which ends with it if `last`. `start`: a segment begins with it, unless
   * one did just before (`prelude`). `inside`: it is entered, the parts in it come next.
   */
  init?: boolean
  last?: boolean
  start?: boolean
  prelude?: boolean
  inside?: boolean
}

function uint32(data: Uint8Array, at: number): number {
  return ((data[at]! << 24) | (data[at + 1]! << 16) | (data[at + 2]! << 8) | data[at + 3]!) >>> 0
}

/** The box beginning at `at`: null if its header is cut off, false if there is none. */
function box(data: Uint8Array, at: number): Part | null | false {
  if (at + 8 > data.length)
    return null
  const type = String.fromCharCode(...data.subarray(at + 4, at + 8))
  if (!/^[\w ]{4}$/.test(type))
    return false
  let size = uint32(data, at)
  let header = 8
  if (size === 1) {
    if (at + 16 > data.length)
      return null
    size = uint32(data, at + 8) * 2 ** 32 + uint32(data, at + 12)
    header = 16
  }
  else if (size === 0) {
    size = Infinity
  }
  if (size < header)
    return false
  return {
    header,
    size: size - header,
    init: type === 'ftyp' || type === 'moov',
    last: type === 'moov',
    start: SEGMENT_BOXES.has(type),
    prelude: type !== 'moof',
  }
}

/** A number of WebM of 1 to 8 bytes: null if it is cut off, false if it isn't one. */
function vint(data: Uint8Array, at: number, id: boolean): { value: number, length: number } | null | false {
  if (at >= data.length)
    return null
  const length = Math.clz32(data[at]!) - 23
  if (length > 8)
    return false
  if (at + length > data.length)
    return null
  // An id keeps the bits that tell its length.
  let value = id
    ? data[at]!
    : data[at]! & (0xFF >> length)
  let ones = value === 0xFF >> length
  for (let i = 1; i < length; i++) {
    value = value * 256 + data[at + i]!
    ones &&= data[at + i] === 0xFF
  }
  return {
    value: !id && ones
      ? Infinity
      : value,
    length,
  }
}

/** The element of WebM beginning at `at`, as `box`. */
function element(data: Uint8Array, at: number): Part | null | false {
  const id = vint(data, at, true)
  if (!id)
    return id
  const size = vint(data, at + id.length, false)
  if (!size)
    return size
  const cluster = id.value === CLUSTER
  return {
    header: id.length + size.length,
    size: size.value,
    // Those before the clusters: what comes after the tracks (cues, tags) isn't needed.
    init: !cluster,
    last: id.value === TRACKS,
    start: cluster,
    inside: id.value === SEGMENT || size.value === Infinity,
  }
}

/** The size of the picture an initialization segment tells, in pixels, and whether what follows is protected. */
export function describeInit(init: Uint8Array): { pixels: number, protected: boolean } {
  return uint32(init, 0) === EBML
    ? describeWebm(init)
    : describeMp4(init)
}

/** Where the boxes of `type` begin, wherever they are: there is nothing in the way to take for one. */
function find(data: Uint8Array, type: string): number[] {
  const [a, b, c, d] = Array.from(type, char => char.charCodeAt(0))
  const found: number[] = []
  for (let at = 4; at + 4 <= data.length; at++) {
    if (data[at] === a && data[at + 1] === b && data[at + 2] === c && data[at + 3] === d)
      found.push(at - 4)
  }
  return found
}

function describeMp4(init: Uint8Array) {
  // The track header ends with the width and height, in 1/65536 of a pixel; those of sound are 0.
  const sizes = find(init, 'tkhd').map((at) => {
    const end = at + uint32(init, at)
    return end <= init.length
      ? (uint32(init, end - 8) / 65536) * (uint32(init, end - 4) / 65536)
      : 0
  })
  return {
    pixels: Math.max(0, ...sizes),
    protected: ['pssh', 'encv', 'sinf'].some(type => find(init, type).length > 0),
  }
}

function describeWebm(init: Uint8Array) {
  let width = 0
  let height = 0
  let isProtected = false
  for (let at = 0; at < init.length;) {
    const id = vint(init, at, true)
    const size = id && vint(init, at + id.length, false)
    if (!id || !size)
      break
    at += id.length + size.length
    if (id.value === ENCRYPTION)
      isProtected = true
    if (ENTERED.has(id.value))
      continue
    if (id.value === PIXEL_WIDTH || id.value === PIXEL_HEIGHT) {
      const value = init.subarray(at, at + size.value).reduce((sum, byte) => sum * 256 + byte, 0)
      if (id.value === PIXEL_WIDTH)
        width = value
      else
        height = value
    }
    at += size.value
  }
  return { pixels: width * height, protected: isProtected }
}

/**
 * Follows what a page appends to a `SourceBuffer`, cut into pieces anywhere, in both formats browsers take (fragmented
 * MP4, WebM): keeps the initialization segment a decoder needs first, and tells where it can start after that.
 */
export class SegmentScanner {
  /** The latest complete initialization segment. */
  init: Uint8Array<ArrayBuffer> | null = null
  /** It is for protected content. */
  protected = false
  /** Its beginning, while it isn't complete. */
  private pending: Uint8Array[] | null = null
  private webm = false
  /** Bytes of the current part still to come. */
  private skip = 0
  /** A header cut off at the end of the last piece. */
  private cut: Uint8Array | null = null
  /** The last part was one a segment begins with. */
  private prelude = false
  /** What came can't be followed: until another initialization segment. */
  private lost = false

  /** Takes the next piece. Returns where in it a segment begins, -1 if none does. */
  feed(piece: Uint8Array): number {
    // Wherever it was, a page begins anew with these.
    if (piece.length >= 8) {
      const webm = uint32(piece, 0) === EBML
      const type = String.fromCharCode(...piece.subarray(4, 8))
      if (webm || type === 'ftyp' || type === 'moov') {
        this.reset()
        this.lost = false
        this.webm = webm
      }
    }
    if (this.lost)
      return -1
    const before = this.cut?.length ?? 0
    const data = this.cut
      ? joined([this.cut, piece])
      : piece
    this.cut = null
    let start = -1
    let at = 0
    while (at < data.length) {
      if (this.skip > 0) {
        const taken = Math.min(this.skip, data.length - at)
        this.collect(data.subarray(at, at + taken))
        this.skip -= taken
        at += taken
        if (this.skip === 0)
          this.complete()
        continue
      }
      const part = this.webm
        ? element(data, at)
        : box(data, at)
      if (part === null && data.length - at < MAX_HEADER) {
        this.cut = data.slice(at)
        break
      }
      if (!part) {
        this.lost = true
        this.pending = null
        break
      }
      if (part.start) {
        // A segment whose first header was cut off can't be begun with: the next one can.
        if (!this.prelude && start < 0 && at >= before)
          start = at - before
        this.pending = null
      }
      this.prelude = !!part.prelude && !!part.start
      if (part.init && (this.pending || this.beginsInit(data, at)))
        this.pending ??= []
      this.ends = !!part.last
      this.collect(data.subarray(at, at + part.header))
      at += part.header
      this.skip = part.inside
        ? 0
        : part.size
      if (this.skip === 0 && !part.inside)
        this.complete()
    }
    return start
  }

  /** The page gave up the segment it was appending (`SourceBuffer.abort`). */
  reset(): void {
    this.pending = null
    this.skip = 0
    this.cut = null
    this.prelude = false
    this.ends = false
  }

  /** The initialization segment ends with the current part. */
  private ends = false

  private beginsInit(data: Uint8Array, at: number): boolean {
    return this.webm
      ? uint32(data, at) === EBML
      : true
  }

  private collect(bytes: Uint8Array): void {
    if (!this.pending)
      return
    this.pending.push(bytes.slice())
    if (this.pending.reduce((sum, b) => sum + b.length, 0) > MAX_INIT)
      this.pending = null
  }

  /** The current part is over. */
  private complete(): void {
    if (!this.ends || !this.pending)
      return
    this.init = joined(this.pending)
    this.protected = describeInit(this.init).protected
    this.pending = null
    this.ends = false
  }
}

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
