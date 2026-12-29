import type { CopyOp } from '@/core/copy/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installTap, tapVideo } from '@/content/page-world/tap'
import { box, bytes, FRAGMENT, INIT } from '../../helpers/media'

const TYPE = 'video/webm; codecs="vp9"'

/** As much of the browser as the tap touches. */
function browserWith() {
  class Win extends EventTarget {
    postMessage(data: unknown, _origin: string, ports: MessagePort[]) {
      this.dispatchEvent(Object.assign(new Event('message'), { source: this, data, ports }))
    }
  }
  const win = new Win()
  class SourceBuffer {
    timestampOffset = 0
    appendWindowStart = 0
    appendWindowEnd = Infinity
    mode = 'segments'
    ranges: [number, number][] = []
    appended = 0
    get buffered() {
      return {
        length: this.ranges.length,
        start: (i: number) => this.ranges[i]![0],
        end: (i: number) => this.ranges[i]![1],
      }
    }

    appendBuffer(data: ArrayBuffer | ArrayBufferView) {
      if (this.appended < 0)
        throw new Error('full')
      this.appended += data.byteLength
    }

    remove() {}
    abort() {}
    changeType() {}
  }
  class MediaSource {
    sourceBuffers: SourceBuffer[] = []
    addSourceBuffer(_type: string) {
      const sb = new SourceBuffer()
      this.sourceBuffers.push(sb)
      return sb
    }

    endOfStream() {}
  }
  class HTMLVideoElement extends EventTarget {
    srcObject: unknown = null
    src = ''
    currentSrc = ''
    currentTime = 0
    buffered = { length: 0 }
    override dispatchEvent(event: Event) {
      // Events of a page reach its window first.
      Object.defineProperty(event, 'composedPath', {
        value: () => [this],
      })
      win.dispatchEvent(event)
      return true
    }
  }
  const videos: HTMLVideoElement[] = []
  let urls = 0
  vi.stubGlobal('window', win)
  vi.stubGlobal('MediaSource', MediaSource)
  vi.stubGlobal('SourceBuffer', SourceBuffer)
  vi.stubGlobal('HTMLVideoElement', HTMLVideoElement)
  vi.stubGlobal('document', {
    querySelectorAll: () => videos,
  })
  vi.stubGlobal('URL', {
    createObjectURL: () => `blob:${++urls}`,
  })
  installTap()
  return {
    /** A page that shows a video fed through Media Source Extensions. */
    page(type = TYPE) {
      const video = new HTMLVideoElement()
      videos.push(video)
      const source = new MediaSource()
      video.src = video.currentSrc = URL.createObjectURL(source as never)
      return {
        video,
        source,
        buffer: source.addSourceBuffer(type),
      }
    },
  }
}

function kinds(ops: CopyOp[]) {
  return ops.map(op => op.op === 'append'
    ? op.data.byteLength
    : op.op)
}

describe('tap', () => {
  let abort: AbortController
  let env: ReturnType<typeof browserWith>
  beforeEach(() => {
    abort = new AbortController()
    env = browserWith()
  })
  afterEach(() => {
    abort.abort()
    vi.unstubAllGlobals()
  })

  async function tap(video: unknown, signal = abort.signal) {
    const port = await tapVideo(video as HTMLVideoElement, signal)
    const ops: CopyOp[] = []
    if (port)
      port.onmessage = ({ data }: MessageEvent<CopyOp>) => ops.push(data)
    return {
      ops,
      port,
      /** What came through the port so far. */
      async read() {
        await new Promise(resolve => setTimeout(resolve, 20))
        return kinds(ops.splice(0))
      },
    }
  }

  it('hands over what was appended before and what is from then on', async () => {
    const { video, source, buffer } = env.page()
    buffer.appendBuffer(bytes(INIT, FRAGMENT))
    buffer.ranges = [
      [0, 5],
    ]
    const { read } = await tap(video)
    expect(await read()).toEqual([
      'source',
      INIT.length,
      FRAGMENT.length,
    ])
    buffer.appendBuffer(FRAGMENT.buffer)
    buffer.remove()
    source.endOfStream()
    expect(await read()).toEqual([FRAGMENT.length, 'remove', 'end'])
  })

  it('begins once the page feeds the video', async () => {
    const { video, buffer } = env.page()
    const { read } = await tap(video)
    expect(await read()).toEqual([])
    buffer.appendBuffer(INIT)
    expect(await read()).toEqual([])
    buffer.appendBuffer(FRAGMENT)
    expect(await read()).toEqual([
      'source',
      INIT.length,
      FRAGMENT.length,
    ])
  })

  it('leaves the page what it appended', () => {
    const { buffer } = env.page()
    const data = bytes(INIT, FRAGMENT)
    buffer.appendBuffer(data)
    expect(buffer.appended).toBe(data.length)
    expect(data.length).toBe(INIT.length + FRAGMENT.length)
    buffer.appended = -1
    expect(() => buffer.appendBuffer(data)).toThrow('full')
  })

  it('has nothing to copy of sound and of videos the page doesn\'t feed', async () => {
    const { video, buffer } = env.page('audio/webm; codecs="opus"')
    buffer.appendBuffer(bytes(INIT, FRAGMENT))
    video.buffered.length = 1
    expect((await tap(video)).port).toBeNull()
    video.currentSrc = video.src = 'https://example.com/video.mp4'
    expect((await tap(video)).port).toBeNull()
  })

  it('can\'t copy protected videos', async () => {
    const { video, buffer } = env.page()
    buffer.appendBuffer(bytes(box('ftyp', 20), box('moov', box('pssh', 40)), FRAGMENT))
    expect((await tap(video)).port).toBeNull()
  })

  it('goes on with the next source of the same video', async () => {
    const { video, buffer } = env.page()
    buffer.appendBuffer(bytes(INIT, FRAGMENT))
    const { read } = await tap(video)
    await read()
    const next = env.page()
    video.src = video.currentSrc = next.video.currentSrc
    video.dispatchEvent(new Event('loadstart'))
    EventTarget.prototype.dispatchEvent.call(video, new Event('loadstart'))
    expect(await read()).toEqual(['none'])
    next.buffer.appendBuffer(bytes(INIT, FRAGMENT))
    expect(await read()).toEqual([
      'source',
      INIT.length,
      FRAGMENT.length,
    ])
  })

  it('stops when told to', async () => {
    const { video, buffer } = env.page()
    buffer.appendBuffer(bytes(INIT, FRAGMENT))
    const stop = new AbortController()
    const { read } = await tap(video, stop.signal)
    await read()
    stop.abort()
    buffer.appendBuffer(FRAGMENT)
    expect(await read()).toEqual([])
  })
})
