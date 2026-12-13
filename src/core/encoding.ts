export interface Size {
  width: number
  height: number
}

export interface Encoding {
  active: boolean
  scaleResolutionDownBy: number
  /** bit/s */
  maxBitrate: number
}

/**
 * A ceiling more than four times what a movie needs on average (its quantizer bottoms out first), as the encoder's
 * rate control budgets each frame from it: a cut takes a frame of about 2.4 bit per pixel, and with less headroom
 * (24 bit per pixel and second) hardware encoders paid for it with a second of blurred frames.
 */
const BITS_PER_PIXEL_SECOND = 96
const MIN_BITRATE = 4_000_000
const MAX_BITRATE = 150_000_000
/** Encoded sizes go in quarter-octave steps, so resizing the player reconfigures the encoder only now and then. */
const STEPS_PER_OCTAVE = 4
/**
 * A smaller picture is only worth a new encoder from half the size on. Recreating hardware encoders often can break
 * the page's own hardware decoder on Windows (PIPELINE_ERROR_DECODE: "Failed to acquire key mutex").
 */
const SHRINK_FROM = 2

/**
 * How to send a picture of `source` size that is shown at `view` device pixels: never fewer pixels than shown, and
 * fewer than shown times a quarter octave unless the `current` encoding (of the same source) already sends up to an
 * octave more. A null view (not known yet) sends the full picture, an empty one pauses it.
 */
export function encodingFor(source: Size, view: Size | null, current?: Encoding | null): Encoding {
  if (view && (view.width <= 0 || view.height <= 0))
    return { active: false, scaleResolutionDownBy: 1, maxBitrate: MIN_BITRATE }
  const fit = view
    ? Math.max(source.width / view.width, source.height / view.height)
    : 1
  const scale = evenScale(source, fit > 1
    ? 2 ** (Math.floor(Math.log2(fit) * STEPS_PER_OCTAVE) / STEPS_PER_OCTAVE)
    : 1)
  if (current?.active && current.scaleResolutionDownBy <= scale && scale / current.scaleResolutionDownBy < SHRINK_FROM)
    return current
  const pixels = source.width * source.height / scale ** 2
  return {
    active: true,
    scaleResolutionDownBy: scale,
    maxBitrate: Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, Math.round(pixels * BITS_PER_PIXEL_SECOND))),
  }
}

/** The smallest side sent. */
const MIN_SIDE = 64

/**
 * The size a tab sends the frames of a picture of `source` size at (`RawSender`, Firefox) when it is shown at `view`
 * device pixels: the size shown, at the source's aspect ratio, in even pixels (I420 halves both sides for
 * colour), so that the player shows each pixel as sent instead of scaling the picture once more (a picture scaled by
 * even 0.5 % blurs in wide bands). Never more than the source has. The player only tells settled views, so each new
 * size is worth it; the `current` size is returned as it is when it doesn't change. A null view (not known yet) sends
 * the full picture, an empty one pauses it (null). `maxPixels` caps the size below that (`rawMaxPixels`).
 */
export function rawSizeFor(source: Size, view: Size | null, current?: Size | null, maxPixels = Infinity): Size | null {
  if (view && (view.width <= 0 || view.height <= 0))
    return null
  const fit = Math.max(
    1,
    view
      ? Math.max(source.width / view.width, source.height / view.height)
      : 1,
    Math.sqrt(source.width * source.height / maxPixels),
  )
  const even = (side: number, max: number) => Math.min(max - max % 2, Math.max(MIN_SIDE, Math.ceil(side / 2 - 1e-6) * 2))
  // The tile rounds both sides independently to even device pixels. Fitting it a second
  // time can lose two pixels on one side, forcing the browser to stretch the whole image.
  const exact = view && view.width * view.height <= maxPixels
    && Math.abs(view.width * source.height - view.height * source.width) <= source.width + source.height
  const width = even(exact
    ? view.width
    : source.width / fit, source.width)
  const height = even(exact
    ? view.height
    : source.height / fit, source.height)
  return current?.width === width && current.height === height
    ? current
    : { width, height }
}

/**
 * The scale closest to `scale` (preferably below it) that sends even sides: Chrome encodes odd-sized H.264 in software,
 * which can't keep up with large pictures. WebRTC sends `round(side / scale)` and never upscales.
 */
function evenScale(source: Size, scale: number): number {
  const fits = (width: number) => Math.round(source.height / (source.width / width)) % 2 === 0
  const ideal = source.width / scale
  for (let width = Math.ceil(ideal / 2) * 2; width <= source.width; width += 2) {
    if (fits(width))
      return source.width / width
  }
  for (let width = Math.floor(ideal / 2) * 2; width >= 2; width -= 2) {
    if (fits(width))
      return source.width / width
  }
  return scale
}

const HARDWARE = [
  'video/H265',
  'video/VP9',
  'video/H264',
  'video/AV1',
  'video/VP8',
]
/** VP9 keeps up best at high resolutions. Browsers have no H.265 software encoder worth using. */
const SOFTWARE = [
  'video/VP9',
  'video/H264',
  'video/AV1',
  'video/VP8',
  'video/H265',
]

/** H.264 `profile_idc`s, best first: High, Main, then (Constrained) Baseline. */
const H264_PROFILES = ['64', '4d', '42']

/**
 * Rank of a codec's profile among those of its kind, best first. Chrome lists H.264 Constrained Baseline at level
 * 3.1 first: its hardware encoders then cap the bitrate far below the target and blur cuts, while High (level 5.1)
 * isn't held back. 8-bit profiles come before 10-bit ones, which only cost more.
 */
function profileRank(codec: { mimeType: string, sdpFmtpLine?: string }): number {
  const fmtp = codec.sdpFmtpLine ?? ''
  const param = (name: string) => new RegExp(`(?:^|;)\\s*${name}=([^;]*)`, 'i').exec(fmtp)?.[1]?.trim().toLowerCase()
  switch (codec.mimeType) {
    case 'video/H264': {
      const profile = H264_PROFILES.indexOf(param('profile-level-id')?.slice(0, 2) ?? '')
      const rank = profile < 0
        ? H264_PROFILES.length
        : profile
      // Packetization mode 0 can't split large frames into several packets.
      return 2 * rank + (param('packetization-mode') === '1'
        ? 0
        : 1)
    }
    case 'video/H265':
      return param('profile-id') === '1'
        ? 0
        : 1
    case 'video/VP9':
      return (param('profile-id') ?? '0') === '0'
        ? 0
        : 1
    case 'video/AV1':
      return (param('profile') ?? '0') === '0'
        ? 0
        : 1
    default:
      return 0
  }
}

/**
 * Order for `setCodecPreferences`: hardware encoders first, as software ones can't keep up with large pictures, and
 * the best profile of each codec first. Other entries (retransmission, FEC) keep their place after the codecs.
 */
export function rankCodecs<T extends { mimeType: string, sdpFmtpLine?: string }>(
  codecs: readonly T[],
  hardware: ReadonlySet<T>,
): T[] {
  const rank = (codec: T) => {
    const i = hardware.has(codec)
      ? HARDWARE.indexOf(codec.mimeType)
      : SOFTWARE.indexOf(codec.mimeType)
    if (i < 0)
      return 2 * HARDWARE.length * 10
    return 10 * (hardware.has(codec)
      ? i
      : HARDWARE.length + i) + profileRank(codec)
  }
  return codecs.toSorted((a, b) => rank(a) - rank(b))
}

/**
 * Bytes per second a tab may send as frames (`RawSender`, Firefox), per video: in blocks (`rgtc`) 3840 × 2160 at 30 fps
 * and 2560 × 1440 at 60 fps fit, in I420 2560 × 1440 at 24 fps (133 MB/s) and 1920 × 1080 at 60 fps. The cost goes with
 * the bytes (reading them back, passing them through the parent process, uploading them): 175 MB/s of I420 (2560 × 1440
 * and 1494 × 784 at 24 fps) cost Firefox 10 % of a 12-thread CPU on top of playback, the same pictures in blocks 5 %.
 */
const RAW_BYTES_PER_SECOND = 200_000_000

/**
 * How a tab packs the frames it sends as they are (`RawSender`), both in BT.709 limited range with chroma at half the
 * size each way:
 * - `i420`: the Y, U and V planes, a byte a sample (1.5 bytes a pixel);
 * - `rgtc`: luma in BC4 blocks (RGTC1) and chroma in BC5 blocks (RGTC2, U and V together), each block 4 × 4 samples
 *   (0.75 bytes a pixel). The GPU decodes them as it samples the textures they are uploaded to, so they take half the
 *   bytes to read back, pass on and upload for nothing on the CPU. Each block keeps two levels and six between them:
 *   on frames of films and streams the samples were 52 to 68 dB from the originals, the largest difference on text
 *   edges, which looked the same at four times the size.
 */
export type RawFormat = 'i420' | 'rgtc'

/** A plane of a frame: where its bytes are, and the size of the texture they fill (whole blocks for `rgtc`). */
export interface RawPlane {
  offset: number
  bytes: number
  width: number
  height: number
}

/** Where the planes of a frame of `size` (even sides) are, and the bytes they take. */
export function rawLayout(format: RawFormat, { width, height }: Size): { planes: RawPlane[], bytes: number } {
  const planes: RawPlane[] = []
  let offset = 0
  const add = (w: number, h: number, bytesPerSample: number) => {
    const bytes = w * h * bytesPerSample
    planes.push({ offset, bytes, width: w, height: h })
    offset += bytes
  }
  if (format === 'rgtc') {
    const block = (side: number) => Math.ceil(side / 4) * 4
    // BC4: 8 bytes a block of 16 samples; BC5: two of them.
    add(block(width), block(height), 0.5)
    add(block(width / 2), block(height / 2), 1)
  }
  else {
    add(width, height, 1)
    add(width / 2, height / 2, 1)
    add(width / 2, height / 2, 1)
  }
  return { planes, bytes: offset }
}

/** The most pixels a picture is sent with as frames in `format` at `fps` (null: not known yet, taken for 30). */
export function rawMaxPixels(fps: number | null, format: RawFormat = 'i420'): number {
  const bytesPerPixel = format === 'rgtc'
    ? 0.75
    : 1.5
  return RAW_BYTES_PER_SECOND / bytesPerPixel / Math.max(1, fps ?? 30)
}

/** Longer gaps between frames are pauses or stalls, not the frame rate. */
const RATE_MAX_INTERVAL = 250
/** Weight of the latest interval in the average. */
const RATE_WEIGHT = 0.1

/** The frame rate of a video, from the times between the frames it shows. */
export class FrameRate {
  private interval: number | null = null

  /** The video showed `frames` more frames over `ms`. */
  frames(frames: number, ms: number): void {
    const each = ms / Math.max(1, frames)
    if (each <= 0 || each > RATE_MAX_INTERVAL)
      return
    this.interval = this.interval === null
      ? each
      : this.interval + (each - this.interval) * RATE_WEIGHT
  }

  /** Frames per second, in steps of 6 so that it doesn't change the size sent all the time; null until known. */
  get fps(): number | null {
    return this.interval === null
      ? null
      : Math.max(6, Math.round(1000 / this.interval / 6) * 6)
  }
}
