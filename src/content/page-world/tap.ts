import type { CopyOp, TapRequest } from '@/core/copy/protocol'
import { TAP_REQUEST } from '@/core/copy/protocol'
import { rangesOf, Retainer } from '@/core/copy/retainer'

const INSTALLED = Symbol.for('unison.tap')

/** Longest wait for the page's world to answer: it does at once, or not at all (a tab opened before the extension). */
const ANSWER_MS = 300

/** What the page's world answers `tapVideo`. */
interface TapAnswer {
  unisonTap: string
  /** The copy can follow the video from where it is. */
  ready: boolean
}

/**
 * What the page appended to the buffer of `video` around where it is, and does from now on (`CopyOp`), through the port
 * returned until `signal` ends it. Null where a copy couldn't show the video: the page doesn't feed it through Media Source
 * Extensions, did before the extension was there, or its content is protected.
 */
export async function tapVideo(video: HTMLVideoElement, signal: AbortSignal): Promise<MessagePort | null> {
  const id = crypto.randomUUID()
  const ask = (op: TapRequest['op']) => video.dispatchEvent(new CustomEvent(TAP_REQUEST, {
    detail: JSON.stringify({ op, id } satisfies TapRequest),
    composed: true,
  }))
  const port = await new Promise<MessagePort | null>((resolve) => {
    const answer = (e: MessageEvent<Partial<TapAnswer> | null>) => {
      if (e.source === window && e.data?.unisonTap === id) {
        done(e.data.ready
          ? e.ports[0]!
          : null)
      }
    }
    const timer = setTimeout(done, ANSWER_MS, null)
    function done(port: MessagePort | null) {
      clearTimeout(timer)
      window.removeEventListener('message', answer)
      resolve(port)
    }
    window.addEventListener('message', answer)
    ask('start')
  })
  if (signal.aborted || !port) {
    ask('stop')
    return null
  }
  signal.addEventListener('abort', () => ask('stop'))
  return port
}

interface Tap {
  video: HTMLVideoElement
  port: MessagePort
  /** The buffer of the video's pictures, once it has one. */
  buffer: SourceBuffer | null
  /** Its copy was begun, with all that was kept: from then on, it gets everything. */
  begun: boolean
  stop: () => void
}

/**
 * Runs in the page's main world, before its scripts: keeps what the page appends to its videos through Media Source
 * Extensions around where they are (`Retainer`), and passes it on for those asked for (`tapVideo`).
 *
 * In Firefox, the player's pictures of large AV1 and VP9 videos came late or got lost, whatever it did: once a picture was
 * read, Firefox copied each decoded one on the GPU, in the queue its pages wait in. A copy of the video in the player
 * is shown like any other video, and Firefox stops decoding videos in hidden tabs whose pictures were never read.
 */
export function installTap(): void {
  const w = window as Window & { [INSTALLED]?: true }
  if (w[INSTALLED] || typeof MediaSource === 'undefined')
    return
  w[INSTALLED] = true
  /** Those with pictures. */
  const buffers = new WeakMap<SourceBuffer, { retainer: Retainer, source: MediaSource }>()
  /** Pages revoke the URLs of their sources right after using them. */
  const urls = new Map<string, WeakRef<MediaSource>>()
  /** The videos shown last, to know where they are when something is appended for them. */
  const videos = new WeakMap<MediaSource, WeakRef<HTMLVideoElement>>()
  const taps = new Map<string, Tap>()

  /** Hands `op` over with its bytes. */
  const post = (tap: Tap, op: CopyOp) => tap.port.postMessage(op, op.op === 'append'
    ? [op.data]
    : [])

  const sourceOf = (video: HTMLVideoElement) => {
    const source = video.srcObject instanceof MediaSource
      ? video.srcObject
      : urls.get(video.currentSrc || video.src)?.deref()
    if (source)
      videos.set(source, new WeakRef(video))
    return source
  }

  /** The buffer the video's pictures come from, if its copy can follow it. */
  const bufferOf = (video: HTMLVideoElement): SourceBuffer | null =>
    // With `sequence`, the times of what is appended depend on what was before.
    [
      ...sourceOf(video)?.sourceBuffers ?? [],
    ].find(sb => buffers.has(sb) && sb.mode === 'segments') ?? null

  /** Begins the copy once there is something to begin with, and with another once the video has another buffer. */
  const check = (tap: Tap) => {
    const buffer = bufferOf(tap.video)
    if (buffer !== tap.buffer) {
      if (tap.begun)
        post(tap, { op: 'none' })
      tap.buffer = buffer
      tap.begun = false
    }
    const retainer = buffer && buffers.get(buffer)?.retainer
    if (tap.begun || !retainer?.ready)
      return
    tap.begun = true
    for (const op of retainer.replay())
      post(tap, op)
  }

  const pass = (sb: SourceBuffer, op: () => CopyOp) => {
    for (const tap of taps.values()) {
      if (tap.buffer === sb && tap.begun)
        post(tap, op())
      else
        check(tap)
    }
  }

  /** Where the video fed by `source` is: found by its events, or where the page has it. */
  const timeOf = (source: MediaSource) => {
    const known = videos.get(source)?.deref()
    if (known)
      return known.currentTime
    for (const video of document.querySelectorAll('video')) {
      if (sourceOf(video) === source)
        return video.currentTime
    }
    return 0
  }

  const note = (sb: SourceBuffer, op: CopyOp) => {
    buffers.get(sb)?.retainer.note(op)
    pass(sb, () => op)
  }

  /** `then` runs after each call that didn't throw. */
  function after<T extends object, K extends keyof T>(proto: T, name: K, then: (self: T, args: any[], result: any) => void) {
    const original = proto[name] as (...args: unknown[]) => unknown
    if (typeof original !== 'function')
      return
    // A proxy still looks like the browser's own function to the page.
    proto[name] = new Proxy(original, {
      apply(target, self, args) {
        const result = Reflect.apply(target, self, args)
        try {
          then(self, args, result)
        }
        catch {
          // The page must not notice.
        }
        return result
      },
    }) as T[K]
  }

  after(URL as { createObjectURL: typeof URL.createObjectURL }, 'createObjectURL', (_, [object], url: string) => {
    if (!(object instanceof MediaSource))
      return
    for (const [url, source] of urls) {
      if (!source.deref())
        urls.delete(url)
    }
    urls.set(url, new WeakRef(object))
  })
  after(MediaSource.prototype, 'addSourceBuffer', (source, [type], sb: SourceBuffer) => {
    if (String(type).startsWith('video/')) {
      buffers.set(sb, {
        retainer: new Retainer(String(type)),
        source,
      })
    }
  })
  after(MediaSource.prototype, 'endOfStream', (self) => {
    for (const sb of self.sourceBuffers)
      note(sb, { op: 'end' })
  })
  after(SourceBuffer.prototype, 'appendBuffer', (sb, [data]) => {
    const buffer = buffers.get(sb)
    if (!buffer || sb.mode !== 'segments')
      return
    const piece = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data)
    // As they were for the call: they can only be changed between two.
    const settings = { offset: sb.timestampOffset, from: sb.appendWindowStart, to: sb.appendWindowEnd }
    buffer.retainer.append(piece, settings, rangesOf(sb.buffered), timeOf(buffer.source))
    pass(sb, () => ({ op: 'append', data: piece.slice().buffer, ...settings }))
  })
  after(SourceBuffer.prototype, 'remove', (sb, [from, to]) => note(sb, {
    op: 'remove',
    from: Number(from),
    to: Number(to),
  }))
  after(SourceBuffer.prototype, 'abort', sb => note(sb, { op: 'abort' }))
  after(SourceBuffer.prototype, 'changeType', (sb, [type]) => note(sb, {
    op: 'type',
    type: String(type),
  }))

  window.addEventListener(TAP_REQUEST, (event) => {
    const request = JSON.parse(String((event as CustomEvent<unknown>).detail)) as TapRequest
    if (request.op === 'stop') {
      taps.get(request.id)?.stop()
      return
    }
    const video = event.composedPath()[0]
    if (!(video instanceof HTMLVideoElement))
      return
    const { port1, port2 } = new MessageChannel()
    const changed = () => {
      const tap = taps.get(request.id)
      if (tap)
        check(tap)
    }
    const tap: Tap = {
      video,
      port: port1,
      buffer: null,
      begun: false,
      stop: () => {
        taps.delete(request.id)
        video.removeEventListener('loadstart', changed)
        video.removeEventListener('emptied', changed)
        port1.close()
      },
    }
    video.addEventListener('loadstart', changed)
    video.addEventListener('emptied', changed)
    const buffer = bufferOf(video)
    const retainer = buffer && buffers.get(buffer)?.retainer
    const ready = buffer
      ? !!retainer?.follows(video.currentTime, rangesOf(buffer.buffered))
      // The page has yet to feed it.
      : !!sourceOf(video) && !video.buffered.length
    window.postMessage({ unisonTap: request.id, ready } satisfies TapAnswer, '*', [port2])
    if (ready) {
      taps.set(request.id, tap)
      check(tap)
    }
    else {
      tap.stop()
    }
  }, true)
}
