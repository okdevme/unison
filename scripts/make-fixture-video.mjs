// Generates tests/fixtures/clock.webm: a 120 s video that shows its own timestamp.
// Uses Playwright's Chromium for frames and Playwright's bundled ffmpeg for encoding.

import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { chromium } from '@playwright/test'

const FPS = 4
const SECONDS = Number(process.env.SECONDS ?? 120)
const root = path.join(homedir(), '.cache/ms-playwright')
const dir = readdirSync(root).filter(d => d.startsWith('ffmpeg-')).sort().pop()
const ffmpeg = path.join(root, dir, 'ffmpeg-linux')

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 320, height: 180 },
})
await page.setContent(`<body style="margin:0;background:#1e1b4b;color:#fff;font:bold 56px monospace;
  display:flex;align-items:center;justify-content:center;height:180px"><span id="t"></span></body>`)

const out = 'tests/fixtures/clock.webm'
const args = [
  '-loglevel',
  'error',
  '-f',
  'image2pipe',
  '-framerate',
  String(FPS),
  '-c:v',
  'mjpeg',
  '-i',
  'pipe:0',
  '-y',
  '-an',
  '-c:v',
  'libvpx-vp9',
  '-deadline',
  'realtime',
  '-speed',
  '8',
  '-crf',
  '40',
  '-b:v',
  '0',
  '-threads',
  '1',
  out,
]
const proc = spawn(ffmpeg, args, {
  stdio: ['pipe', 'inherit', 'inherit'],
})
for (let i = 0; i < FPS * SECONDS; i++) {
  const t = i / FPS
  await page.evaluate(text => (document.getElementById('t').textContent = text), `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`)
  proc.stdin.write(await page.screenshot({ type: 'jpeg', quality: 70 }))
}
proc.stdin.end()
await new Promise(resolve => proc.on('close', resolve))
await browser.close()
console.log('wrote', out)
