import type { Frames } from './steady-frames'
import type { Held } from '@/core/pacing'
import { FrameSchedule } from '@/core/pacing'
import { ownFrames } from './steady-frames'

/** Frames waiting to be shown beyond this many are dropped: the page stopped drawing. */
const MAX_QUEUED = 8

/** A picture to show: a `VideoFrame`, or an `ImageBitmap` of one. */
interface Closable { close: () => void }

/**
 * Shows pictures as evenly as their tab played them. They come unevenly (see `FrameSchedule`), so each is shown in
 * the first animation frame from when it is due. Showing it in the closest one instead, up to half a refresh early,
 * missed frames due just after a refresh that arrived just after it. Hidden pages get no animation frames: there only
 * the latest picture is kept, to be shown once the page shows again.
 *
 * Works in a window and in a worker (with the worker's own animation frames).
 */
export class Painter<T extends Closable> {
  /** Pictures shown so far. */
  shown = 0
  private readonly queue: { picture: T, due: number }[] = []
  private raf = 0
  private stopped = false

  constructor(
    /** Show the picture (which closes it afterwards, if it must be). */
    private readonly show: (picture: T, due: number) => void,
    /** Whether the page is hidden: no animation frames come then. */
    private readonly hidden: () => boolean,
    private readonly schedule = new FrameSchedule(),
    private readonly frames: Frames = ownFrames,
    /** Whether a late picture is shown before the next one that is due already, rather than dropped. */
    private readonly spare: (now: number) => boolean = () => false,
  ) {}

  /** Pictures waiting to be shown. */
  get waiting(): number {
    return this.queue.length
  }

  /**
   * Show `picture` when it is due, stamped `rtp` by its sender (90 kHz) where known, which held it back where it does.
   * When that is.
   */
  push(picture: T, rtp: number | null | undefined, held: Held | null = null): number {
    if (this.stopped) {
      picture.close()
      return Infinity
    }
    const due = this.schedule.due(performance.now(), rtp, held)
    if (this.hidden()) {
      for (const { picture } of this.queue.splice(0))
        picture.close()
    }
    this.queue.push({ picture, due })
    while (this.queue.length > MAX_QUEUED)
      this.queue.shift()!.picture.close()
    if (!this.raf)
      this.raf = this.frames.request(this.tick)
    return due
  }

  stop(): void {
    if (this.stopped)
      return
    this.stopped = true
    this.frames.cancel(this.raf)
    for (const { picture } of this.queue.splice(0))
      picture.close()
  }

  private readonly tick = (now: number) => {
    this.raf = 0
    // Only one of the pictures due by this refresh can be seen: the latest, or the one before where there are refreshes to
    // spare. Pictures drawn late that way catch up within a few.
    let next: { picture: T, due: number } | undefined
    const due = this.queue.filter(waiting => waiting.due <= now).length
    if (due) {
      const pictures = this.queue.splice(0, due > 1 && this.spare(now)
        ? due - 1
        : due)
      next = pictures.pop()
      for (const { picture } of pictures)
        picture.close()
    }
    if (next) {
      this.shown++
      this.show(next.picture, next.due)
    }
    if (this.queue.length)
      this.raf = this.frames.request(this.tick)
  }
}

/** Draws video frames into a canvas, sized to each frame, and closes them. */
export function frameDrawer(canvas: HTMLCanvasElement | OffscreenCanvas): (frame: VideoFrame) => void {
  // Drawn over a black tile: an opaque canvas skips blending.
  const context = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  return (frame) => {
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
      canvas.width = frame.displayWidth
      canvas.height = frame.displayHeight
    }
    context?.drawImage(frame, 0, 0, canvas.width, canvas.height)
    frame.close()
  }
}

/** µs of the sender's clock as 90 kHz RTP time, as `FrameSchedule` takes it. */
export function rtpOf(timestamp: number): number {
  return Math.round(timestamp * 0.09) % 2 ** 32
}
