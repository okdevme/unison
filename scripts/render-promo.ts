/**
 * Renders scenes from `scenes.ts` to `promo/out/<theme>/<id>.png`, or with `--transparent` without the page's
 * background to `promo/out/<theme>-transparent/<id>.png` (for the README).
 * Usage: node scripts/render-promo.ts [--theme light] [--transparent] [id...]
 */
import type { Scene } from '../promo/scenes.ts'
import { mkdir } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { scenes } from '../promo/scenes.ts'

const { values, positionals } = parseArgs({
  options: {
    theme: { type: 'string', default: 'dark' },
    transparent: { type: 'boolean', default: false },
  },
  allowPositionals: true,
})
const selected = positionals.length
  ? scenes.filter(s => positionals.includes(s.id))
  : scenes
const folder = values.transparent
  ? `${values.theme}-transparent`
  : values.theme
const out = fileURLToPath(new URL(`../promo/out/${folder}/`, import.meta.url))
await mkdir(out, { recursive: true })

const server = await createServer({
  configFile: fileURLToPath(new URL('../promo/vite.config.ts', import.meta.url)),
  server: { port: 0 },
})
const [browser] = await Promise.all([
  chromium.launch({ channel: 'chromium' }),
  server.listen(),
])
const base = server.resolvedUrls!.local[0]

/** Renders one scene in a page of its own. */
async function render(scene: Scene) {
  const page = await browser.newPage({
    viewport: { width: scene.width, height: scene.height },
  })
  try {
    await page.goto(`${base}?scene=${scene.id}&theme=${values.theme}${values.transparent ? '&transparent' : ''}`)
    await page.locator('#stage > *').first().waitFor()
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map(image => image.decode()))
    })
    // Pages in frames (the Unison Player) mark their root `data-ready` once their pictures show.
    await page.waitForFunction(() => [
      ...document.querySelectorAll('iframe'),
    ]
      .every(frame => frame.contentDocument?.documentElement.hasAttribute('data-ready')))
    // Let simulated hover and measured overlays settle.
    await page.waitForTimeout(1200)
    const file = `${out}${scene.id}.png`
    await page.locator('#stage').screenshot({ path: file, omitBackground: values.transparent })
    console.log(file)
  }
  finally {
    await page.close()
  }
}

try {
  // Scenes render in parallel, a few at a time: most of each one is waiting.
  const queue = [...selected]
  const workers = Math.min(queue.length, Math.max(2, availableParallelism()))
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let scene = queue.shift(); scene; scene = queue.shift())
      await render(scene)
  }))
}
finally {
  await browser.close()
  await server.close()
}
