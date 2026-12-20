import type { FramesHost, Parkable } from './frames-host'
import type { RawInput, RawOutput } from './raw-worker'
import type { TrackInput, TrackOutput } from './track-worker'
import type { RawFrame } from '@/content/relay'
import type { RawFormat } from '@/core/encoding'
import type { MirrorRequest } from '@/core/protocol'
import { browser } from 'wxt/browser'
import { frameDrawer, Painter } from './painter'

/** Chrome's breakout box, exposed to windows there only. */
interface BreakoutBox {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }
}

/** A received frame: Chrome tells its RTP timestamp. */
type TimedFrame = VideoFrame & { metadata: () => { rtpTimestamp?: number } }

/**
 * A canvas showing a received picture, with the number of frames it showed so far and the size of the last (a canvas
 * painted by a worker keeps its own `width` and `height`).
 */
export type PictureCanvas = HTMLCanvasElement & { framesShown: number, frameWidth: number, frameHeight: number }

function pictureCanvas(): PictureCanvas {
  return Object.assign(document.createElement('canvas'), {
    framesShown: 0,
    frameWidth: 0,
    frameHeight: 0,
    width: 0,
    height: 0,
  })
}

const pictures = new WeakMap<MediaStream, HTMLElement>()

/**
 * The one element showing a received picture. Tiles move it around instead of making their own, which would be black
 * until its first frame whenever tiles are recreated (switching layouts or modes).
 *
 * Where the browser can, it is a canvas painted by `Painter`: Chrome shows two or more received videos at half the
 * screen's refresh rate (its frame rate decider lowers it once several WebRTC videos are drawn), and a video element
 * shows each frame as it arrives, unevenly. Elsewhere it is a video element. Pictures a tab sends as frames
 * (`RawPicture`) have their own canvas.
 */
export function pictureFor(stream: MediaStream | RawPicture): HTMLElement {
  if (stream instanceof RawPicture)
    return stream.element
  let el = pictures.get(stream)
  if (!el) {
    const { MediaStreamTrackProcessor: Processor } = globalThis as BreakoutBox
    const track = stream.getVideoTracks()[0]
    el = Processor && track
      ? paintTrack(track, Processor)
      : video(stream)
    el.className = 'size-full object-contain'
    el.draggable = false
    pictures.set(stream, el)
  }
  return el
}

function video(stream: MediaStream): HTMLVideoElement {
  const el = document.createElement('video')
  el.muted = true
  el.autoplay = true
  el.playsInline = true
  el.disablePictureInPicture = true
  el.srcObject = stream
  return el
}

/**
 * Paints the frames of a received `track` until it ends (the connection closed or was replaced), in a worker of its own
 * (`track-worker.ts`) where the browser can move the canvas and the frames there, in the page otherwise.
 */
function paintTrack(track: MediaStreamTrack, Processor: NonNullable<BreakoutBox['MediaStreamTrackProcessor']>): PictureCanvas {
  const frames = new Processor({ track }).readable
  return paintInWorker(frames) ?? paintHere(frames)
}

function paintInWorker(frames: ReadableStream<VideoFrame>): PictureCanvas | null {
  // In a content script the worker URL resolves against the site. Loading fails asynchronously,
  // after the frames have already been transferred, so keep them in the page player.
  if (!browser.tabs?.connect)
    return null

  const canvas = pictureCanvas()
  let worker: Worker | null = null
  try {
    const offscreen = canvas.transferControlToOffscreen()
    worker = new Worker(new URL('./track-worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({ type: 'init', canvas: offscreen, frames } satisfies TrackInput, [offscreen, frames])
  }
  catch {
    worker?.terminate()
    return null
  }
  const w = worker
  const onVisibility = () => w.postMessage({ type: 'hidden', hidden: document.hidden } satisfies TrackInput)
  document.addEventListener('visibilitychange', onVisibility)
  onVisibility()
  w.addEventListener('message', ({ data }: MessageEvent<TrackOutput>) => {
    if (data.type === 'shown') {
      canvas.framesShown = data.shown
      canvas.frameWidth = data.width
      canvas.frameHeight = data.height
      return
    }
    document.removeEventListener('visibilitychange', onVisibility)
    w.terminate()
  })
  return canvas
}

function paintHere(frames: ReadableStream<VideoFrame>): PictureCanvas {
  const canvas = pictureCanvas()
  const draw = frameDrawer(canvas)
  const painter: Painter<VideoFrame> = new Painter((frame) => {
    canvas.frameWidth = frame.displayWidth
    canvas.frameHeight = frame.displayHeight
    draw(frame)
    canvas.framesShown = painter.shown
  }, () => document.hidden)
  const reader = frames.getReader()
  void (async () => {
    for (;;) {
      const { value: frame, done } = await reader.read().catch(() => ({ value: undefined, done: true as const }))
      if (done || !frame)
        break
      // The sender's capture time, which keeps to the frame rate far better than the arrival.
      painter.push(frame, (frame as TimedFrame).metadata().rtpTimestamp)
    }
    painter.stop()
    reader.cancel().catch(() => {})
  })()
  return canvas
}

let formats: RawFormat[] | undefined

/**
 * The formats a `RawPicture` shows frames in, the one preferred first: `rgtc` where WebGL 2 decodes its blocks (the
 * picture's worker checks again).
 */
export function rawFormats(): RawFormat[] {
  if (!formats) {
    formats = ['i420']
    try {
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2')
      if (gl?.getExtension('EXT_texture_compression_rgtc'))
        formats = ['rgtc', 'i420']
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    }
    catch {
      // No WebGL 2.
    }
  }
  return formats
}

/**
 * The picture of a tab that sends its frames as they are (`RawSender`), shown by a worker of its own (`raw-worker.ts`):
 * the GPU converts each frame, paced like a received track's. Frames come over the tab's port, or straight to the
 * worker through a relay (`receive`). Tells the tab what was taken in, so that it sends no more than the player keeps
 * up with. In a page (the page player), the worker runs in a frame of the extension's (`FramesHost`), which takes the
 * frames relayed under `token` itself: `element` is that frame then, the canvas otherwise.
 */
export class RawPicture {
  readonly element: PictureCanvas | (Parkable & PictureCanvas)
  private readonly send: (message: RawInput, transfer?: Transferable[]) => void
  private readonly stop: () => void
  private readonly onVisibility = () => this.post({ type: 'hidden', hidden: document.hidden })
  private closed = false

  constructor(request: (message: MirrorRequest) => void, host: FramesHost | null = null, token = '') {
    const onOutput = (message: RawOutput) => {
      if (this.closed)
        return
      if (message.type === 'shown') {
        this.element.framesShown = message.shown
        this.element.frameWidth = message.width
        this.element.frameHeight = message.height
      }
      else {
        request({ type: 'ack', timestamp: message.timestamp })
      }
    }
    if (host) {
      const picture = host.picture(token, onOutput)
      this.element = Object.assign(picture.element, { framesShown: 0, frameWidth: 0, frameHeight: 0 }) as Parkable & PictureCanvas
      this.send = picture.post
      this.stop = picture.close
    }
    else {
      const canvas = this.element = pictureCanvas()
      canvas.className = 'size-full object-contain'
      canvas.draggable = false
      const offscreen = canvas.transferControlToOffscreen()
      const worker = new Worker(new URL('./raw-worker.ts', import.meta.url), { type: 'module' })
      worker.addEventListener('message', (e: MessageEvent<RawOutput>) => onOutput(e.data))
      worker.postMessage({ type: 'init', canvas: offscreen } satisfies RawInput, [offscreen])
      this.send = (message, transfer = []) => worker.postMessage(message, transfer)
      this.stop = () => worker.terminate()
    }
    document.addEventListener('visibilitychange', this.onVisibility)
    this.onVisibility()
  }

  /** Frames of the tab come through `port` too (`relayPort`), straight to the worker that shows them. */
  receive(port: MessagePort): void {
    this.post({ type: 'port', port }, [port])
  }

  /** A frame of the tab (`MirrorEvent` `frame`). */
  frame({ timestamp, width, height, format, data }: RawFrame): void {
    this.post({
      type: 'frame',
      timestamp,
      width,
      height,
      format,
      data,
    }, [data])
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.stop()
  }

  private post(message: RawInput, transfer: Transferable[] = []): void {
    if (!this.closed)
      this.send(message, transfer)
  }
}
