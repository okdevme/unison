/**
 * Renders scenes from `scenes.ts` to `promo/out/<theme>/<id>.png`, or with `--transparent` without the page's
 * background to `promo/out/<theme>-transparent/<id>.png` (for the README). `--pills` renders each service pill
 * instead, transparent at twice the size, to `promo/out/<theme>-pills/<service id>.png`, and `--badges` each store
 * badge in the same way, to `promo/out/<theme>-badges/<store id>.png`.
 * `--docs` also copies each render to its folder in `docsFolders` (`scenes.ts`). On its own, `--docs` renders
 * everything `docsFolders` maps, in both themes (or the one given with `--theme`), and copies it there.
 * Ids limit the renders to those scenes, services and stores.
 * Usage: node scripts/render-promo.ts [--theme light] [--transparent | --pills | --badges] [--docs] [id...]
 */
import type { Scene } from '../promo/scenes.ts'
import { copyFile, mkdir } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { docsFolders, scenes } from '../promo/scenes.ts'

type Kind = keyof typeof docsFolders

/** One kind of render in one theme. */
interface Job {
  kind: Kind
  theme: string
}

const { values, positionals } = parseArgs({
  options: {
    theme: { type: 'string' },
    transparent: { type: 'boolean', default: false },
    pills: { type: 'boolean', default: false },
    badges: { type: 'boolean', default: false },
    docs: { type: 'boolean', default: false },
  },
  allowPositionals: true,
})

/** Scenes named on the command line, or all of them. */
function named(list: Scene[]) {
  return positionals.length
    ? list.filter(s => positionals.includes(s.id))
    : list
}

/** Kinds that render the parts of one page (`?pills`) instead of scenes, by the attribute with each part's id. */
const parts: Partial<Record<Kind, string>> = {
  pills: 'data-service',
  badges: 'data-store',
}

const kind: Kind = (['pills', 'badges', 'transparent'] as const).find(kind => values[kind]) ?? 'opaque'
/** Plain `--docs`: every mapped render, in both themes unless one is given. */
const docsSuite = values.docs && kind === 'opaque'
const jobs: Job[] = docsSuite
  ? (values.theme
      ? [values.theme]
      : ['dark', 'light'])
      .flatMap(theme => (Object.keys(docsFolders) as Kind[])
        .filter(kind => Object.keys(docsFolders[kind]).length)
        .map(kind => ({ kind, theme })))
  : [
      { kind, theme: values.theme ?? 'dark' },
    ]

/** The scenes a job renders: with plain `--docs`, only those `docsFolders` maps. */
function scenesOf(job: Job) {
  const docs = docsFolders[job.kind]
  return named(docsSuite && !docs['*']
    ? scenes.filter(s => docs[s.id])
    : scenes)
}

/** `promo/out/` folder of a job's renders. */
function outOf(job: Job) {
  const folder = job.kind === 'opaque'
    ? job.theme
    : `${job.theme}-${job.kind}`
  return fileURLToPath(new URL(`../promo/out/${folder}/`, import.meta.url))
}

/** With `--docs`, copies a render named `id` to its folder in `docsFolders`, if it has one. */
async function toDocs(job: Job, file: string, id: string) {
  const docs = docsFolders[job.kind]
  const target = docs[id] ?? docs['*']
  if (!values.docs || !target)
    return
  const dir = fileURLToPath(new URL(`../${target.replaceAll('{theme}', job.theme)}/`, import.meta.url))
  await mkdir(dir, { recursive: true })
  await copyFile(file, `${dir}${id}.png`)
  console.log(`  → ${dir}${id}.png`)
}

if (values.docs && !docsSuite && !Object.keys(docsFolders[kind]).length)
  console.warn(`--docs: no folders for ${kind} renders in docsFolders (promo/scenes.ts), nothing is copied`)
await Promise.all(jobs.map(job => mkdir(outOf(job), { recursive: true })))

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
async function render(job: Job, scene: Scene) {
  const transparent = job.kind === 'transparent'
  const page = await browser.newPage({
    viewport: { width: scene.width, height: scene.height },
  })
  try {
    await page.goto(`${base}?scene=${scene.id}&theme=${job.theme}${transparent ? '&transparent' : ''}`)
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
    const file = `${outOf(job)}${scene.id}.png`
    await page.locator('#stage').screenshot({ path: file, omitBackground: transparent })
    console.log(file)
    await toDocs(job, file, scene.id)
  }
  finally {
    await page.close()
  }
}

/** Renders each part of a page (such as a service pill) alone, transparent and at twice the size, named by its id. */
async function renderParts(job: Job, attribute: string) {
  const page = await browser.newPage({ deviceScaleFactor: 2 })
  try {
    await page.goto(`${base}?${job.kind}&transparent&theme=${job.theme}`)
    const elements = page.locator(`[${attribute}]`)
    await elements.first().waitFor()
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map(image => image.decode()))
    })
    for (const element of await elements.all()) {
      const id = (await element.getAttribute(attribute))!
      if (positionals.length && !positionals.includes(id))
        continue
      const file = `${outOf(job)}${id}.png`
      await element.screenshot({ path: file, omitBackground: true })
      const box = await element.boundingBox()
      console.log(file, `${box!.width}×${box!.height}`)
      await toDocs(job, file, id)
    }
  }
  finally {
    await page.close()
  }
}

/** Renders the jobs' scenes in parallel, a few at a time (most of each one is waiting), then those of parts. */
async function renderJobs() {
  const queue = jobs
    .filter(job => !parts[job.kind])
    .flatMap(job => scenesOf(job).map(scene => [job, scene] as const))
  const workers = Math.min(queue.length, Math.max(2, availableParallelism()))
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let next = queue.shift(); next; next = queue.shift())
      await render(...next)
  }))
  for (const job of jobs) {
    const attribute = parts[job.kind]
    if (attribute)
      await renderParts(job, attribute)
  }
}

try {
  await renderJobs()
}
finally {
  await browser.close()
  await server.close()
}
