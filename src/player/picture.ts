import { FrameSchedule } from '@/core/pacing'

/** Chrome's breakout box, exposed to windows there only. */
interface BreakoutBox {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }
}

/** A canvas showing a received picture, with the number of frames it showed so far. */
export type PictureCanvas = HTMLCanvasElement & { framesShown: number }

/** Frames waiting to be shown beyond this many are dropped: the page stopped drawing. */
const MAX_QUEUED = 8
/** Refreshes the screen's refresh interval is taken from. */
const REFRESH_WINDOW = 30

const pictures = new WeakMap<MediaStream, HTMLElement>()

/**
 * The one element showing a received picture. Tiles move it around instead of making their own, which would be black
 * until its first frame whenever tiles are recreated (switching layouts or modes).
 *
 * Where the browser can, it is a canvas painted by `paint`: Chrome shows two or more received videos at half the
 * screen's refresh rate (its frame rate decider lowers it once several WebRTC videos are drawn), and a video element
 * shows each frame as it arrives, unevenly. Elsewhere it is a video element.
 */
export function pictureFor(stream: MediaStream): HTMLElement {
  let el = pictures.get(stream)
  if (!el) {
    const { MediaStreamTrackProcessor: Processor } = globalThis as BreakoutBox
    const track = stream.getVideoTracks()[0]
    el = Processor && track
      ? paint(track, Processor)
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
 * A canvas showing the frames of `track` as evenly as its tab plays them. They come unevenly (see `FrameSchedule`),
 * so each is drawn in the animation frame closest to when it is due. Hidden pages get no animation frames: there only
 * the latest frame is kept, to be drawn once the page shows again. Stops with the track.
 */
function paint(track: MediaStreamTrack, Processor: NonNullable<BreakoutBox['MediaStreamTrackProcessor']>): PictureCanvas {
  const canvas = Object.assign(document.createElement('canvas'), { framesShown: 0, width: 0, height: 0 })
  // Drawn over a black tile: an opaque canvas skips blending.
  const context = canvas.getContext('2d', { alpha: false })
  const reader = new Processor({ track }).readable.getReader()
  const schedule = new FrameSchedule()
  const queue: { frame: VideoFrame, due: number }[] = []
  const refreshes: number[] = []
  let refresh = 1000 / 60
  let lastTick: number | null = null
  let raf = 0
  let stopped = false

  const draw = (frame: VideoFrame) => {
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
      canvas.width = frame.displayWidth
      canvas.height = frame.displayHeight
    }
    context?.drawImage(frame, 0, 0, canvas.width, canvas.height)
    frame.close()
    canvas.framesShown++
  }

  const tick = (now: number) => {
    raf = 0
    if (lastTick !== null) {
      refreshes.push(now - lastTick)
      if (refreshes.length > REFRESH_WINDOW)
        refreshes.shift()
      refresh = refreshes.toSorted((a, b) => a - b)[refreshes.length >> 1]!
    }
    // Only the latest frame due by this refresh can be seen.
    let next: VideoFrame | undefined
    while (queue.length && queue[0]!.due <= now + refresh / 2) {
      next?.close()
      next = queue.shift()!.frame
    }
    if (next)
      draw(next)
    if (queue.length) {
      lastTick = now
      raf = requestAnimationFrame(tick)
    }
    else {
      lastTick = null
    }
  }

  const stop = () => {
    if (stopped)
      return
    stopped = true
    cancelAnimationFrame(raf)
    for (const { frame } of queue.splice(0))
      frame.close()
    reader.cancel().catch(() => {})
  }

  void (async () => {
    // Ends with the track: the connection closed or was replaced.
    for (;;) {
      const { value: frame, done } = await reader.read().catch(() => ({ value: undefined, done: true as const }))
      if (done || !frame || stopped) {
        frame?.close()
        break
      }
      const due = schedule.due(performance.now())
      if (document.hidden) {
        for (const { frame } of queue.splice(0))
          frame.close()
      }
      queue.push({ frame, due })
      while (queue.length > MAX_QUEUED)
        queue.shift()!.frame.close()
      if (!raf)
        raf = requestAnimationFrame(tick)
    }
    stop()
  })()

  return canvas
}
