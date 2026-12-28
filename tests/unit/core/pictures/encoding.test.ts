import { describe, expect, it } from 'vitest'
import { encodingFor, FrameRate, rankCodecs, rawLayout, rawMaxPixels, rawSizeFor } from '@/core/pictures/encoding'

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

describe('rawSizeFor', () => {
  const kino = { width: 3840, height: 2016 }

  it('sends the size shown, in even pixels, at the source\'s aspect ratio', () => {
    for (const [source, view] of [
      [
        uhd,
        { width: 1524, height: 857 },
      ],
      [
        kino,
        { width: 890, height: 467 },
      ],
      [
        { width: 2560, height: 1440 },
        { width: 1001, height: 563 },
      ],
      [
        { width: 1917, height: 1080 },
        { width: 700, height: 400 },
      ],
    ] as const) {
      const size = rawSizeFor(source, view)!
      expect([size.width % 2, size.height % 2], `${source.width}×${source.height}`).toEqual([0, 0])
      const shown = Math.min(view.width / source.width, view.height / source.height)
      expect(size.width).toBeGreaterThanOrEqual(source.width * shown - 1e-6)
      expect(size.width).toBeLessThanOrEqual(source.width * shown + 2)
      expect(size.width / size.height).toBeCloseTo(source.width / source.height, 1)
    }
    expect(rawSizeFor(uhd, { width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 })
    // The main tile of the player: each pixel sent is a pixel shown.
    expect(rawSizeFor({ width: 2560, height: 1440 }, { width: 1532, height: 862 })).toEqual({ width: 1532, height: 862 })
  })

  it('never sends more than the source, nor a side under 64 pixels', () => {
    expect(rawSizeFor({ width: 1280, height: 720 }, { width: 3840, height: 2160 })).toEqual({ width: 1280, height: 720 })
    expect(rawSizeFor(uhd, null)).toEqual(uhd)
    expect(rawSizeFor({ width: 1279, height: 719 }, null)).toEqual({ width: 1278, height: 718 })
    expect(rawSizeFor(uhd, { width: 1, height: 1 })).toEqual({ width: 64, height: 64 })
  })

  it('follows the view exactly, and keeps the current size while it doesn\'t change', () => {
    const current = rawSizeFor(uhd, { width: 1920, height: 1080 })!
    expect(rawSizeFor(uhd, { width: 1920, height: 1080 }, current)).toBe(current)
    expect(rawSizeFor(uhd, { width: 1912, height: 1076 }, current)).toEqual({ width: 1912, height: 1076 })
    expect(rawSizeFor(uhd, { width: 1500, height: 844 }, current)).toEqual({ width: 1500, height: 844 })
    expect(rawSizeFor(uhd, { width: 1940, height: 1091 }, current)).toEqual({ width: 1940, height: 1092 })
  })

  it('keeps independently rounded tile sides pixel for pixel', () => {
    const view = { width: 1496, height: 784 }
    expect(rawSizeFor(kino, view)).toEqual(view)
  })

  it('pauses a picture no tile shows', () => {
    expect(rawSizeFor(uhd, { width: 0, height: 0 })).toBeNull()
  })

  it('sends no more pixels than allowed', () => {
    const size = rawSizeFor(uhd, { width: 3840, height: 2160 }, null, 1920 * 1080)!
    expect(size).toEqual({ width: 1920, height: 1080 })
    const capped = rawSizeFor(kino, null, null, 1_000_000)!
    expect(capped.width * capped.height).toBeLessThan(1_000_000 * 1.05)
    expect(capped.width * capped.height).toBeGreaterThan(1_000_000 * 0.95)
  })
})

describe('rawMaxPixels', () => {
  it('keeps the bytes a second within the budget, whatever the frame rate', () => {
    // 2560 × 1440 at 24 fps and 1920 × 1080 at 60 fps go as they are.
    expect(rawMaxPixels(24)).toBeGreaterThanOrEqual(2560 * 1440)
    expect(rawMaxPixels(60)).toBeGreaterThanOrEqual(1920 * 1080)
    expect(rawMaxPixels(60)).toBeLessThan(2560 * 1440)
    expect(rawMaxPixels(null)).toBe(rawMaxPixels(30))
  })

  it('lets twice the pixels through in blocks', () => {
    expect(rawMaxPixels(24, 'rgtc')).toBe(rawMaxPixels(24, 'i420') * 2)
    // 4K at 30 fps and 1440p at 60 fps go as they are.
    expect(rawMaxPixels(30, 'rgtc')).toBeGreaterThanOrEqual(3840 * 2160)
    expect(rawMaxPixels(60, 'rgtc')).toBeGreaterThanOrEqual(2560 * 1440)
  })
})

describe('rawLayout', () => {
  it('puts the planes of I420 one after the other', () => {
    expect(rawLayout('i420', { width: 6, height: 4 })).toEqual({
      planes: [
        {
          offset: 0,
          bytes: 24,
          width: 6,
          height: 4,
        },
        {
          offset: 24,
          bytes: 6,
          width: 3,
          height: 2,
        },
        {
          offset: 30,
          bytes: 6,
          width: 3,
          height: 2,
        },
      ],
      bytes: 36,
    })
  })

  it('takes whole 4 × 4 blocks, 8 bytes each for luma and 16 for both chroma planes', () => {
    // 1494 × 784: luma 374 × 196 blocks, chroma (747 × 392) 187 × 98 blocks.
    const { planes, bytes } = rawLayout('rgtc', { width: 1494, height: 784 })
    expect(planes).toEqual([
      {
        offset: 0,
        bytes: 374 * 196 * 8,
        width: 1496,
        height: 784,
      },
      {
        offset: 374 * 196 * 8,
        bytes: 187 * 98 * 16,
        width: 748,
        height: 392,
      },
    ])
    expect(bytes).toBe(374 * 196 * 8 + 187 * 98 * 16)
  })

  it('takes half the bytes of I420 for sides a multiple of 8', () => {
    const size = { width: 2560, height: 1440 }
    expect(rawLayout('rgtc', size).bytes * 2).toBe(rawLayout('i420', size).bytes)
  })
})

describe('frameRate', () => {
  it('tells the frame rate in steps, unmoved by jitter and pauses', () => {
    const rate = new FrameRate()
    expect(rate.fps).toBeNull()
    for (let i = 0; i < 200; i++) {
      rate.frames(1, i % 2
        ? 36
        : 47.4)
    }
    rate.frames(1, 1000)
    expect(rate.fps).toBe(24)
    for (let i = 0; i < 200; i++)
      rate.frames(2, 33.4)
    expect(rate.fps).toBe(60)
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
