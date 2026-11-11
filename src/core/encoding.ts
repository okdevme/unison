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
