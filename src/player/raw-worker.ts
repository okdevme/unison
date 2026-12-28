import type { TextureSet } from './packed'
import type { StageSource } from './stage-screen'
import type { BitmapFrame, Drawn, Hello, RawFrame } from '@/content/mirror/frame-relay'
import type { Size } from '@/core/layout/layout'
import type { Place, StageLayout } from '@/core/layout/stage'
import type { RawFormat } from '@/core/pictures/encoding'
import type { RelayOutput } from '@/entrypoints/relay/worker'
import { Beats } from '@/core/timing/beat'
import { FrameSchedule } from '@/core/timing/pacing'
import { WallClock } from '@/core/timing/wall-clock'
import { PackedCanvas, PackedFrame, PackedScreen, PackedStage, Uploads } from './packed'
import { Painter, rtpOf } from './painter'
import { BitmapStage } from './stage-screen'
import { ownFrames, SteadyFrames } from './steady-frames'

/** Messages to the worker of the `RawPicture`s, about one of them. */
export type RawCommand
  /** `bitmaps`: frames may come as bitmaps that stay on the GPU (`BitmapFrame`), for all pictures of a page or none. */
  = | { type: 'init', canvas: OffscreenCanvas, bitmaps: boolean }
    /**
     * A frame in `format`, its planes one after the other (`rawLayout`); `timestamp`: when the tab showed it, µs of its
     * clock.
     */
    | { type: 'frame', timestamp: number, width: number, height: number, format: RawFormat, data: ArrayBuffer }
    | { type: 'hidden', hidden: boolean }
    /** Which pictures the stage shows and where, instead of their canvases; `canvas`: the stage's, the first time. */
    | { type: 'stage', layout: StageLayout, canvas?: OffscreenCanvas }
    /** A port frames come through as well (`relayPort`), as `frame` messages without their type. */
    | { type: 'port', port: MessagePort }
    /** The picture is gone. */
    | { type: 'close' }

/** `id`: the picture meant. */
export type RawInput = RawCommand & { id: number }

/**
 * Pictures shown so far, and the size of the last; frames taken in (shown or not), for the tab to send more; the
 * pictures the stage shows from now on (`ids`), the others are up to date in their own canvases again; whether the page is
 * to change at every refresh (`setPulse`).
 */
export type RawOutput = { id: number } & (
  | { type: 'shown', shown: number, width: number, height: number }
  | { type: 'ack', timestamp: number, hold: number | null }
  | { type: 'staged', ids: number[] }
  | { type: 'pulse', on: boolean }
)

/** The worker's global scope (the DOM typings don't include workers'). */
const scope = globalThis as unknown as {
  postMessage: (message: RawOutput) => void
  addEventListener: (type: 'message', listener: (e: MessageEvent<RawInput>) => void) => void
}

const pictures = new Map<number, Picture>()
let bitmaps = false
/** The canvas several pictures share, once the page made one (`showOnStage`). */
let stage: BitmapStage | PackedStage | null = null

/**
 * The canvas of a picture whose frames may come as bitmaps: showing one hands its texture to the browser's compositor,
 * with nothing drawn. Frames that come packed after all are drawn in a canvas of their own first.
 */
class BitmapScreen {
  private readonly context: ImageBitmapRenderingContext
  private packed: { canvas: OffscreenCanvas, target: PackedCanvas, uploads: Uploads } | null = null
  /** The latest picture while the stage shows it, which may draw it again. */
  private kept: ImageBitmap | null = null
  private onStage = false

  constructor(private readonly canvas: OffscreenCanvas) {
    const context = canvas.getContext('bitmaprenderer', { alpha: false })
    if (!context)
      throw new Error('ImageBitmapRenderingContext is not available')
    this.context = context
  }

  get uploads(): Uploads {
    if (!this.packed) {
      const canvas = new OffscreenCanvas(1, 1)
      const target = new PackedCanvas(canvas)
      this.packed = {
        canvas,
        target,
        uploads: new Uploads(target),
      }
    }
    return this.packed.uploads
  }

  /** The size of the picture shown, null if it can't be. */
  draw(frame: PackedFrame | ImageBitmap): Size | null {
    let bitmap: ImageBitmap
    if (frame instanceof PackedFrame) {
      const set = frame.upload()
      if (!set)
        return null
      this.packed!.target.show(set)
      frame.close()
      bitmap = this.packed!.canvas.transferToImageBitmap()
    }
    else {
      bitmap = frame
    }
    const { width: w, height: h } = bitmap
    if (this.onStage) {
      this.kept?.close()
      this.kept = bitmap
    }
    else {
      this.transfer(bitmap)
    }
    return { w, h }
  }

  /** Has the stage show the picture, or its own canvas again, which takes the latest one over. */
  moveToStage(on: boolean): void {
    this.onStage = on
    if (!on && this.kept) {
      this.transfer(this.kept)
      this.kept = null
    }
  }

  /** What the stage draws. */
  get source(): StageSource | null {
    const image = this.kept ?? this.canvas
    return image.width && image.height
      ? { image, w: image.width, h: image.height }
      : null
  }

  private transfer(bitmap: ImageBitmap): void {
    const { width, height } = bitmap
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.context.transferFromImageBitmap(bitmap)
  }

  close(): void {
    this.context.transferFromImageBitmap(null)
    this.kept?.close()
    this.packed?.target.close()
  }
}

/** Pictures the page was last told to be on the stage. */
let staged: number[] = []
/** How often `arrange` was called: a later layout ends what an earlier one still had to do. */
let arranged = 0

/** Resolves once what the worker drew before should be on the screen. */
async function reachedScreen(): Promise<void> {
  for (let i = 0; i < 2; i++)
    await new Promise(resolve => ownFrames.request(resolve))
}

/**
 * Draws the pictures of `layout` on the stage from now on, the others in their own canvases again. The page is told
 * once those canvases reached the screen, and shows them then instead of what it showed. Until it did, pictures that
 * leave the stage stay there as they are.
 */
async function arrange(layout: StageLayout): Promise<void> {
  const turn = ++arranged
  const show = (places: Place[]) => {
    stage!.arrange({ ...layout, places })
    // Drawn after the tasks.
    afterwards(() => {})
  }
  const ids = layout.places.map(place => place.id).filter(id => pictures.has(id)).sort((a, b) => a - b)
  for (const [id, picture] of pictures)
    picture.moveToStage(ids.includes(id))
  const leaving = stage!.places.filter(({ id }) => staged.includes(id) && !ids.includes(id))
  show([
    ...leaving,
    ...layout.places,
  ])
  if (ids.join() === staged.join())
    return
  await reachedScreen()
  if (turn !== arranged)
    return
  staged = ids
  scope.postMessage({ id: 0, type: 'staged', ids })
  if (leaving.length) {
    await reachedScreen()
    if (turn === arranged)
      show(layout.places)
  }
}

const beats = new Beats()
const wall = new WallClock()
const tasks: (() => void)[] = []
/** The stage is drawn once all pictures due had their turn. */
const frames = new SteadyFrames(() => {
  if (!tasks.length)
    drawStage()
})

/**
 * How long after a draw the tabs are asked for the next pictures (ms): once the page is on its way to the GPU, as what
 * reading them starts there holds up all that comes after it (`RawSender.next`). Asked for at once, it got ahead of a
 * quarter of the pages; 2 ms after the draw, it still kept the GPU busy when some of the next pages came.
 */
const CALL_DELAY = 1
/** Pictures drawn since the last call. */
const drawnPictures = new Set<Picture>()

function callNext(): void {
  for (const picture of drawnPictures)
    picture.callNext()
  drawnPictures.clear()
}

const { port1: taskStart, port2: taskEnd } = new MessageChannel()
taskEnd.onmessage = runTasks

function runTasks(): void {
  for (const task of tasks.splice(0))
    task()
  drawStage()
  setTimeout(callNext, CALL_DELAY)
}

/**
 * How long after the animation frame pictures are drawn where they leave some refreshes out and there is time (ms), as at
 * 75 Hz. Drawn at once, a page came just in time for Windows' compositor to take it for the next refresh, or just too
 * late: pictures of a single video got to the screen one refresh after they were drawn for a while, then two, back and
 * forth. 3 or 6 ms later it is always two. At 120 Hz, pictures were lost that way.
 */
const DRAW_DELAY = 3
/** How much later timers come than asked for, evened out. Too late to draw by them if it's this much (on battery). */
let timersLate = 0
const TIMERS_LATE = 2
const TIMERS_RATE = 0.1

function runTasksLater(): void {
  const from = performance.now()
  setTimeout(() => {
    timersLate += (performance.now() - from - DRAW_DELAY - timersLate) * TIMERS_RATE
    runTasks()
  }, DRAW_DELAY)
}

function drawStage(): void {
  if (!stage?.changed)
    return
  if (stage instanceof BitmapStage)
    stage.draw(id => pictures.get(id)?.bitmap ?? null)
  else
    stage.draw(id => pictures.get(id)?.textures ?? null)
}

/**
 * Runs `task` right after the current animation frame, rather than in it. Chrome's compositor waits for canvases drawn
 * there: they ask for a frame of the compositor's, which it expects an answer to. Those drawn in an animation frame of
 * a worker it doesn't expect, and draws the page once the first of them came, the next one only a frame later.
 *
 * All pictures due are drawn in the same task. With one each, the compositor's messages for the canvases could come in
 * between: one canvas then had nothing new to answer with and missed its turn, and the page changed twice.
 */
function afterwards(task: () => void): void {
  if (tasks.push(task) > 1)
    return
  if (timersLate < TIMERS_LATE && beats.leavesLongRefreshes(performance.now()))
    runTasksLater()
  else
    taskStart.postMessage(null)
}

/** Without a picture shown for this long (ms), frames are uploaded as they come. */
const UPLOAD_WAIT = 25
/** How long after a draw frames are uploaded (ms): once it is on its way to the screen, and well before the next one. */
const UPLOAD_DELAY = 4
const uploads: PackedFrame[] = []
let uploading: ReturnType<typeof setTimeout> | undefined
let drawnAt = Number.NEGATIVE_INFINITY

/**
 * Uploads `frame` between two draws: at once if it is due with the next one, otherwise a little after that.
 * Uploaded as they came, frames of 2560 × 1440 held up the draws of others by up to 5 ms, which then missed their
 * refresh. Uploaded right after a draw, they got to the GPU before what was drawn did: Firefox hands that on once the
 * worker's tasks are done.
 */
function uploadLater(frame: PackedFrame, due: number): void {
  const since = performance.now() - drawnAt
  if (since > UPLOAD_WAIT || (since >= UPLOAD_DELAY && due - drawnAt < UPLOAD_WAIT)) {
    frame.upload()
    return
  }
  uploads.push(frame)
  if (since < UPLOAD_DELAY)
    uploadSoon()
}

function uploadSoon(): void {
  clearTimeout(uploading)
  uploading = setTimeout(() => {
    for (const frame of uploads.splice(0))
      frame.upload()
  }, drawnAt + UPLOAD_DELAY - performance.now())
}

/** Without a picture shown for this long (ms), the page needn't change at every refresh any more. */
const PULSE_WAIT = 500
let pulse: ReturnType<typeof setInterval> | undefined

/** Has the page change at every refresh (`setPulse`) while fast pictures leave some of them out. */
function keepPulse(): void {
  if (pulse !== undefined || !beats.leavesPulseRefreshes(performance.now()))
    return
  scope.postMessage({ id: 0, type: 'pulse', on: true })
  pulse = setInterval(() => {
    const now = performance.now()
    if (now - drawnAt < PULSE_WAIT && beats.leavesPulseRefreshes(now))
      return
    clearInterval(pulse)
    pulse = undefined
    scope.postMessage({ id: 0, type: 'pulse', on: false })
  }, PULSE_WAIT)
}

function drawn(): void {
  drawnAt = performance.now()
  keepPulse()
  if (uploads.length)
    uploadSoon()
}

/** Bitmaps, which this canvas didn't ask for, only count as shown. */
function drawPacked(screen: PackedScreen, frame: PackedFrame | ImageBitmap): Size | null {
  if (frame instanceof PackedFrame)
    return screen.draw(frame)
  const { width: w, height: h } = frame
  frame.close()
  return { w, h }
}

/**
 * How often the page and the tabs are told what was shown and taken in, at most (ms). Told of each picture, two videos of
 * 60 fps woke up a thread in each of four processes 240 times a second for it.
 */
const TELL_MS = 45
let telling: ReturnType<typeof setTimeout> | undefined

/** Tells the page about all pictures: at once, and then again once enough time went by. */
function tell(): void {
  if (telling !== undefined)
    return
  let told = false
  for (const picture of pictures.values())
    told = picture.tell() || told
  if (told) {
    telling = setTimeout(() => {
      telling = undefined
      tell()
    }, TELL_MS)
  }
}

/** The picture of a tab: takes its frames in and shows them in its canvas when they are due. */
class Picture {
  hidden = false
  private readonly screen: BitmapScreen | PackedScreen
  private readonly painter: Painter<PackedFrame | ImageBitmap>
  private readonly schedule: FrameSchedule
  private readonly ports: MessagePort[] = []
  /** The port that leads straight to the tab, which said hello through it. */
  private tab: MessagePort | null = null
  /** The timestamp of the latest frame. */
  private latest = 0
  /** The timestamp of the latest frame acknowledged. */
  private acked = 0
  /** The size of the picture shown, until the page was told of it. */
  private size: Size | null = null
  /** When the latest frame came up in its tab, where known. */
  private up: number | null = null
  private onStage = false

  constructor(private readonly id: number, canvas: OffscreenCanvas) {
    const screen = this.screen = bitmaps
      ? new BitmapScreen(canvas)
      : new PackedScreen(canvas)
    this.schedule = new FrameSchedule('raw', (due, period, late) => beats.shift(id, due, period, performance.now(), this.up, late))
    const show = (frame: PackedFrame | ImageBitmap) => {
      const size = screen instanceof BitmapScreen
        ? screen.draw(frame)
        : drawPacked(screen, frame)
      if (!size) {
        frame.close()
        return
      }
      if (this.onStage && stage)
        stage.changed = true
      drawnPictures.add(this)
      drawn()
      this.size = size
      tell()
    }
    this.painter = new Painter(bitmaps
      ? frame => afterwards(() => show(frame))
      : show, () => this.hidden, this.schedule, frames, now => beats.spare(now))
  }

  /** Has the stage show it, or its own canvas again. */
  moveToStage(on: boolean): void {
    this.onStage = on
    if (this.screen instanceof BitmapScreen) {
      this.screen.moveToStage(on)
    }
    else {
      this.screen.moveToStage(on && stage instanceof PackedStage
        ? stage
        : null)
    }
  }

  /** What the stage draws, one or the other. */
  get bitmap(): StageSource | null {
    return this.screen instanceof BitmapScreen
      ? this.screen.source
      : null
  }

  get textures(): TextureSet | null {
    return this.screen instanceof PackedScreen
      ? this.screen.source
      : null
  }

  /** Takes in a frame to be shown when due, and tells the tab. */
  take(input: RawFrame | BitmapFrame): void {
    const { timestamp } = input
    this.latest = timestamp
    const frame = 'bitmap' in input
      ? input.bitmap
      : new PackedFrame(input, this.screen)
    wall.sample()
    this.up = 'up' in input && input.up !== undefined
      ? wall.local(input.up)
      : null
    beats.tick = frames.period
    beats.tickAt = frames.tick
    beats.tickEarly = frames.early
    const due = this.painter.push(frame, rtpOf(timestamp), 'age' in input
      ? input
      : null)
    if (frame instanceof PackedFrame)
      uploadLater(frame, due)
    tell()
  }

  /** Tells the tab which frames were taken in, and the page what was shown. Whether there was anything to tell. */
  tell(): boolean {
    const { id, size, latest } = this
    const acks = latest !== this.acked
    if (acks) {
      this.acked = latest
      scope.postMessage({
        id,
        type: 'ack',
        timestamp: latest,
        hold: this.schedule.hold,
      })
    }
    if (size) {
      this.size = null
      scope.postMessage({
        id,
        type: 'shown',
        shown: this.painter.shown,
        width: size.w,
        height: size.h,
      })
    }
    return acks || size !== null
  }

  /** Has the tab look for the next picture, and send it unless one is waiting to be drawn. */
  callNext(): void {
    this.tab?.postMessage({
      drawn: this.painter.waiting
        ? 0
        : this.latest,
    } satisfies Drawn)
  }

  /** Takes the frames coming through `port`, and through the ports handed on through it (`RelayOutput`). */
  listen(port: MessagePort): void {
    this.ports.push(port)
    port.onmessage = ({ data }: MessageEvent<RelayOutput>) => {
      if ('source' in data)
        this.listen(data.source)
      // Told that the port leads here, the tab sends its frames.
      else if ('hello' in data)
        this.answer(port)
      else
        this.take(data)
    }
  }

  private answer(port: MessagePort): void {
    this.tab = port
    port.postMessage({ hello: true } satisfies Hello)
  }

  close(): void {
    for (const port of this.ports)
      port.close()
    drawnPictures.delete(this)
    this.painter.stop()
    this.screen.close()
    beats.drop(this.id)
  }
}

/**
 * Shows the frames of the `RawPicture`s in their canvases, paced like a received track's (`Painter`), in a worker: its
 * animation frames come on time whatever the page is busy with. All pictures of a page share one, so that those due
 * together (`Beats`) reach the compositor together: from a worker each, one of them now and then came a frame later.
 */
scope.addEventListener('message', ({ data: message }) => {
  const { id } = message
  const picture = pictures.get(id)
  switch (message.type) {
    case 'init':
      bitmaps = message.bitmaps
      pictures.set(id, new Picture(id, message.canvas))
      break
    case 'frame':
      picture?.take(message)
      break
    case 'port':
      picture?.listen(message.port)
      break
    case 'hidden':
      if (picture)
        picture.hidden = message.hidden
      break
    case 'stage':
      if (message.canvas) {
        stage = bitmaps
          ? new BitmapStage(message.canvas)
          : new PackedStage(message.canvas)
      }
      if (stage)
        void arrange(message.layout)
      break
    case 'close':
      picture?.close()
      pictures.delete(id)
      stage?.drop(id)
  }
})
