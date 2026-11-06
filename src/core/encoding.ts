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

/** About 0.4 bit per pixel of a 60 fps picture: more than a movie needs to look like its source. */
const BITS_PER_PIXEL_SECOND = 24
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

/** Software encoders: VP9 keeps up best at high resolutions. */
const CODECS = [
  'video/VP9',
  'video/H264',
  'video/AV1',
  'video/VP8',
]

/**
 * Order for `setCodecPreferences`: hardware encoders first, as software ones can't keep up with large pictures.
 * Other entries (retransmission, FEC) keep their place after the codecs.
 */
export function rankCodecs<T extends { mimeType: string }>(codecs: readonly T[], hardware: ReadonlySet<T>): T[] {
  const rank = (codec: T) => {
    const i = CODECS.indexOf(codec.mimeType)
    if (i < 0)
      return 2 * CODECS.length
    return hardware.has(codec)
      ? i
      : CODECS.length + i
  }
  return codecs.toSorted((a, b) => rank(a) - rank(b))
}
