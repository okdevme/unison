/** Renders scenes from `scenes.ts` to `promo/out/<theme>/<id>.png`. Usage: node scripts/render-promo.ts [--theme light] [id...] */
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { scenes } from '../promo/scenes.ts'

const { values, positionals } = parseArgs({
  options: {
    theme: { type: 'string', default: 'dark' },
  },
  allowPositionals: true,
})
const selected = positionals.length
  ? scenes.filter(s => positionals.includes(s.id))
  : scenes
const out = fileURLToPath(new URL(`../promo/out/${values.theme}/`, import.meta.url))
await mkdir(out, { recursive: true })

const server = await createServer({
  configFile: fileURLToPath(new URL('../promo/vite.config.ts', import.meta.url)),
  server: { port: 0 },
})
await server.listen()
const base = server.resolvedUrls!.local[0]
const browser = await chromium.launch({ channel: 'chromium' })

try {
  for (const scene of selected) {
    const page = await browser.newPage({
      viewport: { width: scene.width, height: scene.height },
    })
    await page.goto(`${base}?scene=${scene.id}&theme=${values.theme}`)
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
    await page.locator('#stage').screenshot({ path: file })
    console.log(file)
    await page.close()
  }
}
finally {
  await browser.close()
  await server.close()
}
