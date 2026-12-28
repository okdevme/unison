import type { CopyOp } from './protocol'
import { describeInit, SegmentScanner } from './segments'

/** Pictures begin up to this much (s) after a video: it shows the first one then. */
export const SLACK = 0.2
/** What is this far (s) behind the video isn't kept. */
const BEHIND = 10
const MB = 1 << 20
/**
 * No more bytes than this are kept: of videos of 1440p and more (Firefox itself keeps 100 MB of each), and of others,
 * whose pictures can be sent just as well.
 */
const MAX_LARGE = 128 * MB
const MAX_SMALL = 8 * MB
/** From this many on, a video is copied better than its pictures are sent. */
export const LARGE_PIXELS = 2560 * 1300

/** Start and end of what is buffered, seconds. */
export type Ranges = [from: number, to: number][]

type Append = Extract<CopyOp, { op: 'append' }>

/** A segment, with what was done to the buffer until the next one. */
interface Group {
  /** What a decoder needs to know before it. */
  type: string
  init: Uint8Array<ArrayBuffer>
  /** Its pictures have many pixels. */
  large: boolean
  ops: CopyOp[]
  bytes: number
  /** What was buffered before it, and what it added, once known. */
  before: Ranges
  added: [from: number, to: number] | null
  /** The one before it is there too: it leaves the decoder ready for this one. */
  follows: boolean
}

export function rangesOf(buffered: TimeRanges): Ranges {
  return Array.from({ length: buffered.length }, (_, i) => [
    buffered.start(i),
    buffered.end(i),
  ])
}

function within(time: number, [from, to]: Ranges[number]): boolean {
  return from <= time + SLACK && to > time
}

/** The first part of `after` that isn't in `before`. */
function added(before: Ranges, after: Ranges): [from: number, to: number] | null {
  for (const [from, to] of after) {
    let start = from
    for (const range of before) {
      if (range[0] <= start && range[1] > start)
        start = range[1]
    }
    if (start < to) {
      const next = before.find(range => range[0] > start)
      return [
        start,
        next
          ? Math.min(to, next[0])
          : to,
      ]
    }
  }
  return null
}

/**
 * Keeps what a page appended to a `SourceBuffer` around where its video is, for a copy to begin with: what is
 * buffered can't be read back.
 */
export class Retainer {
  private readonly scanner = new SegmentScanner()
  private groups: Group[] = []

  constructor(private type: string) {}

  /** What was appended can't be copied: it is protected. */
  get protected(): boolean {
    return this.scanner.protected
  }

  /** There is something to begin a copy with. */
  get ready(): boolean {
    return this.groups.length > 0
  }

  /** Whether a copy could show the video from `time` on, with `buffered`: with what is kept, or what is still to come. */
  follows(time: number, buffered: Ranges): boolean {
    if (this.protected)
      return false
    if (!buffered.some(range => within(time, range)))
      return true
    return this.groups.some((group, i) => {
      const range = group.added ?? (i === this.groups.length - 1
        ? added(group.before, buffered)
        : null)
      return !!range && within(time, range)
    })
  }

  /** The page appended `piece`, with `buffered` before it and its video at `time`. */
  append(piece: Uint8Array, settings: Pick<Append, 'offset' | 'from' | 'to'>, buffered: Ranges, time: number): void {
    const start = this.scanner.feed(piece)
    const { init } = this.scanner
    if (this.scanner.protected || !init) {
      this.groups = []
      return
    }
    const push = (data: Uint8Array) => {
      const last = this.groups.at(-1)
      if (!last || !data.length)
        return
      last.ops.push({ op: 'append', data: data.slice().buffer, ...settings })
      last.bytes += data.length
    }
    if (start < 0) {
      push(piece)
    }
    else {
      const last = this.groups.at(-1)
      if (last)
        last.added = added(last.before, buffered)
      push(piece.subarray(0, start))
      this.groups.push({
        type: this.type,
        init,
        large: last?.init === init
          ? last.large
          : describeInit(init).pixels >= LARGE_PIXELS,
        ops: [],
        bytes: 0,
        before: buffered,
        added: null,
        follows: !!last,
      })
      push(piece.subarray(start))
    }
    this.trim(time)
  }

  /** Anything else the page did to the buffer. */
  note(op: CopyOp): void {
    if (op.op === 'type')
      this.type = op.type
    else if (op.op === 'abort')
      this.scanner.reset()
    this.groups.at(-1)?.ops.push(op)
  }

  /** What has a new buffer hold what is kept. */
  replay(): CopyOp[] {
    const ops: CopyOp[] = []
    let type: string | null = null
    for (const group of this.groups) {
      if (type === null)
        ops.push({ op: 'source', type: group.type })
      else if (type !== group.type && !group.follows)
        ops.push({ op: 'type', type: group.type })
      type = group.type
      if (!group.follows) {
        ops.push({
          op: 'append',
          data: group.init.slice().buffer,
          offset: 0,
          from: 0,
          to: Infinity,
        })
      }
      for (const op of group.ops) {
        if (op.op === 'type')
          type = op.type
        ops.push(op.op === 'append'
          ? {
              ...op,
              data: op.data.slice(0),
            }
          : op)
      }
    }
    return ops
  }

  private trim(time: number): void {
    const large = this.groups.some(group => group.large)
    let bytes = this.groups.reduce((sum, group) => sum + group.bytes, 0)
    let gone = false
    this.groups = this.groups.filter((group, i) => {
      const keep = i === this.groups.length - 1
        || ((!group.added || group.added[1] > time - BEHIND) && bytes <= (large
          ? MAX_LARGE
          : MAX_SMALL))
      if (keep) {
        if (gone)
          group.follows = false
      }
      else {
        bytes -= group.bytes
      }
      gone = !keep
      return keep
    })
  }
}
