import type { Ticks } from '@/content/ticks'
import { ticks } from '@/content/ticks'
import { FrameStamps } from '@/core/timing/stamps'

/** Chrome's breakout box, exposed to windows there only. */
interface Generator extends MediaStreamTrack {
  readonly writable: WritableStream<VideoFrame>
}
type GeneratorClass = new (init: { kind: 'video' }) => Generator

/** How often the video is looked at for a new frame: well within a frame of 60 fps. */
const POLL_MS = 4
/**
 * A frame shown longer than this (paused, stalled) is sent again: the connection may have come up since, and the
 * encoder needs a frame to show a new size.
 */
const REPEAT_MS = 250
/** Frames waiting to be taken by the track: no more are picked up until it takes them. */
const MAX_PENDING = 2

/** Whether this browser can make a track of polled frames (Chrome): `pollFrames` returns null elsewhere. */
export function pollsFrames(): boolean {
  return typeof (globalThis as { MediaStreamTrackGenerator?: GeneratorClass }).MediaStreamTrackGenerator === 'function'
    && typeof VideoFrame !== 'undefined'
}

/**
 * Copies of frames, for sending a frame again. Chrome may pass a frame of the same decoded picture as the last one on
 * to a WebRTC sender only once, whatever its timestamp (seen on some machines, at any frame rate): a paused video's
 * first frame lost while the connection came up (or its encoding was off) was then never sent again. Copies get
 * through.
 */
class FrameCopies {
  private canvas: OffscreenCanvas | null = null
  private context: OffscreenCanvasRenderingContext2D | null = null

  copy(frame: VideoFrame, timestamp: number): VideoFrame {
    if (typeof OffscreenCanvas === 'undefined')
      return new VideoFrame(frame, { timestamp })
    const { displayWidth: width, displayHeight: height } = frame
    if (!this.canvas || !this.context) {
      this.canvas = new OffscreenCanvas(width, height)
      this.context = this.canvas.getContext('2d', { alpha: false })
    }
    if (!this.context)
      return new VideoFrame(frame, { timestamp })
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.context.drawImage(frame, 0, 0, width, height)
    return new VideoFrame(this.canvas, { timestamp })
  }
}

/**
 * A track showing each frame of `video` exactly once, stamped with when the video showed it.
 *
 * `captureStream()` doesn't: it takes the current frame on a timer of its own, at the frame rate it learned when it
 * started or at 30 fps. Against a video of 24 fps that repeated every fourth or fifth frame, and even at about the
 * video's rate the two drifted and took some frames twice and others never. Hidden tabs also make frames current
 * unevenly, which the stamps (`FrameStamps`) leave out.
 *
 * Returns null where the browser can't make such a track. `onFailure` is called once if reading the video fails for
 * good (a cross-origin or protected video): the track is stopped by then.
 */
export function pollFrames(
  video: HTMLVideoElement,
  onFailure: () => void,
): { track: MediaStreamTrack, stop: () => void } | null {
  const { MediaStreamTrackGenerator: Generator } = globalThis as { MediaStreamTrackGenerator?: GeneratorClass }
  // Frames of an encrypted video can't be read (`VideoFrame` keeps throwing InvalidStateError, as if none was there
  // yet): the element's capture tells that it is protected.
  if (!Generator || typeof VideoFrame === 'undefined' || video.mediaKeys)
    return null
  let track: Generator
  try {
    track = new Generator({ kind: 'video' })
  }
  catch {
    return null
  }
  const writer = track.writable.getWriter()
  const stamps = new FrameStamps()
  const copies = new FrameCopies()
  let pending = 0
  /** The time of the video when its last frame was picked up: a paused video needs no looking at until it seeks. */
  let pickedAt = Number.NaN
  /** When a frame was last sent (ms). */
  let sentAt = Number.NEGATIVE_INFINITY
  let stopped = false
  let clock: Ticks | undefined

  const stop = () => {
    if (stopped)
      return
    stopped = true
    clock?.stop()
    writer.close().catch(() => {})
    track.stop()
  }

  const poll = () => {
    const now = performance.now()
    const resting = video.paused && !video.seeking && video.currentTime === pickedAt
    if (pending >= MAX_PENDING
      || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
      || (resting && now - sentAt < REPEAT_MS)) {
      return
    }
    let frame: VideoFrame
    try {
      frame = new VideoFrame(video)
    }
    catch (error) {
      // No frame to show yet, unless the video became encrypted since; anything else won't go away.
      if ((error as { name?: string } | null)?.name === 'InvalidStateError' && !video.mediaKeys)
        return
      stop()
      onFailure()
      return
    }
    let stamp = stamps.stamp(frame.timestamp, video.playbackRate, now * 1000)
    const repeat = stamp === null
    if (stamp === null) {
      if (now - sentAt < REPEAT_MS) {
        frame.close()
        return
      }
      // The same frame again, as of now: it starts the stamps over once the video moves on.
      stamp = now * 1000
    }
    pickedAt = video.currentTime
    sentAt = now
    const timestamp = Math.round(stamp)
    const stamped = repeat
      ? copies.copy(frame, timestamp)
      : new VideoFrame(frame, { timestamp })
    frame.close()
    pending++
    // The track closes the frames written to it.
    writer.write(stamped)
      .catch(() => stamped.close())
      .finally(() => pending--)
  }

  // Not the page's own timer: a hidden tab that plays no sound runs it once a second.
  clock = ticks(POLL_MS, poll)
  return { track, stop }
}
