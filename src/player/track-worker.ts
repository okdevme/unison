import { frameDrawer, Painter } from './painter'

/** Messages to the worker of a received track's picture (`paintTrack` in `picture.ts`). */
export type TrackInput
  = | { type: 'init', canvas: OffscreenCanvas, frames: ReadableStream<VideoFrame> }
    | { type: 'hidden', hidden: boolean }

/** Pictures shown so far, and the size of the last; `ended`: the track ended, the worker can go. */
export type TrackOutput
  = | { type: 'shown', shown: number, width: number, height: number }
    | { type: 'ended' }

/** A received frame: Chrome tells its RTP timestamp. */
type TimedFrame = VideoFrame & { metadata: () => { rtpTimestamp?: number } }

/** The worker's global scope (the DOM typings don't include workers'). */
const scope = globalThis as unknown as {
  postMessage: (message: TrackOutput) => void
  addEventListener: (type: 'message', listener: (e: MessageEvent<TrackInput>) => void) => void
}

let hidden = false

/**
 * Paints the frames of a received track into the player's canvas, paced by their capture times (`Painter`), in a worker
 * of its own: its animation frames come on time whatever the player's page is busy with. Painted by the page, 20 ms of
 * other work every 100 ms put a third of the frames of a 24 fps film off its cadence.
 */
scope.addEventListener('message', ({ data }) => {
  if (data.type === 'hidden') {
    hidden = data.hidden
    return
  }
  const { canvas, frames } = data
  const draw = frameDrawer(canvas)
  const painter: Painter<VideoFrame> = new Painter((frame) => {
    const { displayWidth: width, displayHeight: height } = frame
    draw(frame)
    scope.postMessage({
      type: 'shown',
      shown: painter.shown,
      width,
      height,
    })
  }, () => hidden)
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
    scope.postMessage({ type: 'ended' })
  })()
})
