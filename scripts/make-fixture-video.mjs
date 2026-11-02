// Generates tests/fixtures/clock.webm: a 120 s video that shows its own timestamp.
// Needs only Playwright's Chromium: frames are drawn on a canvas, encoded to VP9 with WebCodecs
// and muxed into WebM below, so no ffmpeg is required.

import { Buffer } from 'node:buffer'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const FPS = 4
const SECONDS = 120
const KEYFRAME_EVERY = 128
const WIDTH = 320
const HEIGHT = 180
const BITRATE = 20_000
const out = fileURLToPath(new URL('../tests/fixtures/clock.webm', import.meta.url))

const browser = await chromium.launch({ channel: 'chromium' })
let frames
try {
  const page = await browser.newPage()
  // WebCodecs is only available in secure contexts.
  await page.route('https://fixture.local/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto('https://fixture.local/')
  frames = await page.evaluate(async ({ FPS, SECONDS, KEYFRAME_EVERY, WIDTH, HEIGHT, BITRATE }) => {
    const canvas = new OffscreenCanvas(WIDTH, HEIGHT)
    const ctx = canvas.getContext('2d')
    const frames = []
    let failure
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        frames.push({ key: chunk.type === 'key', ms: chunk.timestamp / 1000, data })
      },
      error: (error) => {
        failure = error
      },
    })
    encoder.configure({
      codec: 'vp09.00.10.08',
      width: WIDTH,
      height: HEIGHT,
      framerate: FPS,
      bitrate: BITRATE,
      bitrateMode: 'variable',
    })
    for (let i = 0; i < FPS * SECONDS; i++) {
      const t = i / FPS
      ctx.fillStyle = '#1e1b4b'
      ctx.fillRect(0, 0, WIDTH, HEIGHT)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 56px monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(`${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`, WIDTH / 2, HEIGHT / 2)
      const frame = new VideoFrame(canvas, { timestamp: i * 1e6 / FPS, duration: 1e6 / FPS })
      encoder.encode(frame, { keyFrame: i % KEYFRAME_EVERY === 0 })
      frame.close()
    }
    await encoder.flush()
    if (failure)
      throw failure
    return frames
  }, {
    FPS,
    SECONDS,
    KEYFRAME_EVERY,
    WIDTH,
    HEIGHT,
    BITRATE,
  })
}
finally {
  await browser.close()
}

// Minimal WebM muxer. Every size and uint is 8 bytes wide, so cue offsets are known before the cues are written.
function uint(n) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64BE(BigInt(n))
  return b
}
function float(n) {
  const b = Buffer.alloc(8)
  b.writeDoubleBE(n)
  return b
}
function element(id, ...children) {
  const body = Buffer.concat(children)
  const size = Buffer.alloc(8)
  size.writeBigUInt64BE(BigInt(body.length) | (1n << 56n))
  return Buffer.concat([
    Buffer.from(id, 'hex'),
    size,
    body,
  ])
}

// One cluster per keyframe. Block timecodes are int16 offsets from the cluster start.
const clusters = []
for (const frame of frames) {
  if (frame.key)
    clusters.push({ ms: frame.ms, blocks: [] })
  const cluster = clusters.at(-1)
  const header = Buffer.alloc(4)
  header[0] = 0x81 // track 1
  header.writeInt16BE(frame.ms - cluster.ms, 1)
  header[3] = frame.key ? 0x80 : 0
  cluster.blocks.push(element('A3', header, Buffer.from(frame.data)))
}
const clusterBytes = clusters.map(c => element('1F43B675', element('E7', uint(c.ms)), ...c.blocks))

const info = element('1549A966', element('2AD7B1', uint(1_000_000)), element('4489', float(SECONDS * 1000)))
const tracks = element('1654AE6B', element('AE', element('D7', uint(1)), element('73C5', uint(1)), element('83', uint(1)), element('86', Buffer.from('V_VP9')), element('E0', element('B0', uint(WIDTH)), element('BA', uint(HEIGHT)))))
// Cues sit before the clusters so demuxers find them without a SeekHead.
function cues(firstCluster) {
  let position = firstCluster
  return element('1C53BB6B', ...clusters.map((c, i) => {
    const point = element('BB', element('B3', uint(c.ms)), element('B7', element('F7', uint(1)), element('F1', uint(position))))
    position += clusterBytes[i].length
    return point
  }))
}
const head = info.length + tracks.length
const segment = element('18538067', info, tracks, cues(head + cues(0).length), ...clusterBytes)
const ebml = element('1A45DFA3', element('4286', uint(1)), element('42F7', uint(1)), element('42F2', uint(4)), element('42F3', uint(8)), element('4282', Buffer.from('webm')), element('4287', uint(4)), element('4285', uint(2)))

await writeFile(out, Buffer.concat([ebml, segment]))
console.log('wrote', out)
