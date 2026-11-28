import { describe, expect, it } from 'vitest'
import { encodingFor, rankCodecs } from '@/core/encoding'

const uhd = { width: 3840, height: 2160 }

describe('encodingFor', () => {
  it('sends the full picture until the player tells its size', () => {
    expect(encodingFor(uhd, null)).toEqual({ active: true, scaleResolutionDownBy: 1, maxBitrate: 150_000_000 })
  })

  it('never sends more pixels than shown, nor fewer', () => {
    for (const view of [
      { width: 1920, height: 1080 },
      { width: 1000, height: 400 },
      { width: 700, height: 1000 },
      { width: 1234, height: 694 },
    ]) {
      const { scaleResolutionDownBy: scale } = encodingFor(uhd, view)
      const shown = Math.min(view.width / uhd.width, view.height / uhd.height)
      expect(1 / scale).toBeGreaterThanOrEqual(shown)
      // Up to a quarter octave more, plus a pixel or two to make the sides even.
      expect(1 / scale).toBeLessThan(shown * 2 ** (1 / 4) + 2 / uhd.width)
    }
    expect(encodingFor(uhd, { width: 1920, height: 1080 }).scaleResolutionDownBy).toBe(2)
  })

  it('sends even sides, as hardware H.264 encoders refuse odd ones', () => {
    const sent = (source: { width: number, height: number }, scale: number) => [
      Math.round(source.width / Math.max(scale, 1)),
      Math.round(source.height / Math.max(scale, 1)),
    ]
    // A quarter-octave step of 4K alone would be 2715 × 1527.
    expect(sent(uhd, encodingFor(uhd, { width: 2560, height: 1440 }).scaleResolutionDownBy)).toEqual([2716, 1528])
    for (const source of [
      uhd,
      { width: 1920, height: 800 },
      { width: 1917, height: 1080 },
      { width: 1920, height: 1081 },
      { width: 3840, height: 1607 },
    ]) {
      for (let width = 200; width <= 4000; width += 37) {
        const view = {
          width,
          height: Math.round(width * 0.5625),
        }
        const [w, h] = sent(source, encodingFor(source, view).scaleResolutionDownBy)
        expect([w % 2, h % 2], `${source.width}×${source.height} at ${width}`).toEqual([0, 0])
      }
    }
  })

  it('keeps the encoder settings while the size changes a little', () => {
    const a = encodingFor(uhd, { width: 1500, height: 844 })
    const b = encodingFor(uhd, { width: 1550, height: 872 })
    expect(a).toEqual(b)
  })

  it('does not upscale small videos and scales the bitrate with the pixels', () => {
    const small = encodingFor({ width: 640, height: 360 }, { width: 3840, height: 2160 })
    expect(small.scaleResolutionDownBy).toBe(1)
    expect(small.maxBitrate).toBe(22_118_400)
    expect(encodingFor({ width: 160, height: 90 }, null).maxBitrate).toBe(4_000_000)
    expect(encodingFor(uhd, { width: 960, height: 540 }).maxBitrate).toBe(49_766_400)
    expect(encodingFor(uhd, { width: 1920, height: 1080 }).maxBitrate).toBe(150_000_000)
  })

  it('keeps the current encoding unless the picture must grow or can shrink by half', () => {
    const half = encodingFor(uhd, { width: 1920, height: 1080 })
    // Up to an octave smaller: the encoder is left alone.
    expect(encodingFor(uhd, { width: 1000, height: 563 }, half)).toBe(half)
    expect(encodingFor(uhd, { width: 1920, height: 1080 }, half)).toBe(half)
    // Bigger than sent: grows right away.
    expect(encodingFor(uhd, { width: 2000, height: 1125 }, half).scaleResolutionDownBy).toBeLessThan(2)
    // Half the size or less: shrinks.
    expect(encodingFor(uhd, { width: 960, height: 540 }, half).scaleResolutionDownBy).toBe(4)
    // A paused picture comes back at the size shown.
    const paused = encodingFor(uhd, { width: 0, height: 0 })
    expect(encodingFor(uhd, { width: 960, height: 540 }, paused)).toEqual(encodingFor(uhd, { width: 960, height: 540 }))
  })

  it('pauses a picture no tile shows', () => {
    expect(encodingFor(uhd, { width: 0, height: 0 }).active).toBe(false)
  })
})

describe('rankCodecs', () => {
  const codecs = [
    'video/VP8',
    'video/rtx',
    'video/H264',
    'video/AV1',
    'video/VP9',
    'video/red',
  ].map(mimeType => ({ mimeType }))
  const order = (hardware: string[]) =>
    rankCodecs(codecs, new Set(codecs.filter(c => hardware.includes(c.mimeType)))).map(c => c.mimeType)

  it('puts hardware encoders first', () => {
    expect(order(['video/H264'])).toEqual([
      'video/H264',
      'video/VP9',
      'video/AV1',
      'video/VP8',
      'video/rtx',
      'video/red',
    ])
  })

  it('prefers VP9 in software', () => {
    expect(order([])).toEqual([
      'video/VP9',
      'video/H264',
      'video/AV1',
      'video/VP8',
      'video/rtx',
      'video/red',
    ])
  })

  // As Chrome 157 lists them on Windows, with what `encodingInfo` reports as power efficient there.
  const chrome = [
    ['video/VP8', ''],
    ['video/rtx', ''],
    ['video/H264', 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f', true],
    ['video/H264', 'level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42001f'],
    ['video/H264', 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f'],
    ['video/H264', 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f', true],
    ['video/AV1', 'level-idx=5;profile=0;tier=0'],
    ['video/VP9', 'profile-id=0'],
    ['video/VP9', 'profile-id=2'],
    ['video/H264', 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640033', true],
    ['video/H265', 'level-id=180;profile-id=1;tier-flag=0;tx-mode=SRST', true],
    ['video/H265', 'level-id=180;profile-id=2;tier-flag=0;tx-mode=SRST', true],
    ['video/red', ''],
  ] as const
  const listed = chrome.map(([mimeType, sdpFmtpLine]) => ({ mimeType, sdpFmtpLine }))
  const powerEfficient = new Set(listed.filter((_, i) => chrome[i].length > 2))
  const ranked = (hardware: ReadonlySet<(typeof listed)[number]>) =>
    rankCodecs(listed, hardware).map(c => `${c.mimeType} ${c.sdpFmtpLine}`.trim())

  it('prefers hardware H.265, then the best H.264 profile', () => {
    expect(ranked(powerEfficient)).toEqual([
      'video/H265 level-id=180;profile-id=1;tier-flag=0;tx-mode=SRST',
      'video/H265 level-id=180;profile-id=2;tier-flag=0;tx-mode=SRST',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640033',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f',
      'video/VP9 profile-id=0',
      'video/VP9 profile-id=2',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42001f',
      'video/AV1 level-idx=5;profile=0;tier=0',
      'video/VP8',
      'video/rtx',
      'video/red',
    ])
  })

  it('ranks profiles in software too, H.265 last', () => {
    expect(ranked(new Set())).toEqual([
      'video/VP9 profile-id=0',
      'video/VP9 profile-id=2',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640033',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
      'video/H264 level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42001f',
      'video/AV1 level-idx=5;profile=0;tier=0',
      'video/VP8',
      'video/H265 level-id=180;profile-id=1;tier-flag=0;tx-mode=SRST',
      'video/H265 level-id=180;profile-id=2;tier-flag=0;tx-mode=SRST',
      'video/rtx',
      'video/red',
    ])
  })
})
