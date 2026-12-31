import type { BrowserContext, Page } from '@playwright/test'
import type { Browser, browser as ExtensionApi } from 'wxt/browser'
import type { ViewState } from '../../src/core/protocol'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { test as base, chromium, expect } from '@playwright/test'

/** Available inside extension pages evaluated by the driver. */
declare const chrome: typeof ExtensionApi

const extensionPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.output/chrome-mv3')
export const FIXTURE = 'http://localhost:4517/video.html'

export const test = base.extend<{ autoplay: boolean, context: BrowserContext, extensionId: string, driver: Driver }>({
  /** Pages may play their videos without a click, which browsers don't let them otherwise. */
  autoplay: [
    true,
    { option: true },
  ],
  context: async ({ autoplay }, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        ...(autoplay
          ? ['--autoplay-policy=no-user-gesture-required']
          : []),
      ],
    })
    // All tests with bitmaps or with packed frames, whatever the machine has: `BITMAPS=0 pnpm exec playwright test`.
    if (process.env.BITMAPS)
      await takeBitmaps(context, process.env.BITMAPS !== '0')
    await use(context)
    await context.close()
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers()
    worker ??= await context.waitForEvent('serviceworker')
    await use(new URL(worker.url()).host)
  },
  driver: async ({ context, extensionId }, use) => {
    const page = await context.newPage()
    await page.goto(`chrome-extension://${extensionId}/popup.html`)
    await use(new Driver(page))
  },
})

export { expect }

/**
 * Players opened from now on take their pictures as bitmaps, as they do with a GPU, or never (`showsBitmaps`). What they
 * do otherwise depends on the machine: whether its WebGL is said to be fast enough.
 */
export function takeBitmaps(target: BrowserContext | Page, on: boolean) {
  return target.addInitScript((on) => {
    const { getContext } = OffscreenCanvas.prototype
    OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, type: 'webgl2', options?: WebGLContextAttributes) {
      return options?.failIfMajorPerformanceCaveat && !on
        ? null
        : getContext.call(this, type, { ...options, failIfMajorPerformanceCaveat: false })
    } as typeof getContext
  }, on)
}

/** Talks to the background like the UI does. */
export class Driver {
  constructor(readonly page: Page) {}

  async subscribe(windowOf: Page) {
    await windowOf.bringToFront()
    const title = await windowOf.title()
    await this.page.evaluate(async (title) => {
      const [tab] = await chrome.tabs.query({ title })
      const w = window as unknown as { port?: Browser.runtime.Port, state?: ViewState }
      w.port?.disconnect()
      w.port = chrome.runtime.connect({ name: 'unison-ui' })
      w.port.onMessage.addListener((m: { state: ViewState }) => (w.state = m.state))
      w.port.postMessage({ type: 'subscribe', windowId: tab.windowId })
    }, title)
  }

  state(): Promise<ViewState | undefined> {
    return this.page.evaluate(() => (window as unknown as { state?: ViewState }).state)
  }

  send(message: object) {
    return this.page.evaluate(m => (window as unknown as { port: Browser.runtime.Port }).port.postMessage(m), message)
  }

  /** Add the main video of the given page. */
  async add(videoPage: Page) {
    await this.subscribe(videoPage)
    const title = await videoPage.title()
    await expect
      .poll(async () => {
        const s = await this.state()
        return s?.activeTab?.title === title
          ? s.activeTab.candidates.length
          : 0
      })
      .toBeGreaterThan(0)
    const tab = (await this.state())!.activeTab!
    const c = tab.candidates[0]
    await this.send({
      type: 'add',
      tabId: c.tabId,
      frameId: c.frameId,
      candidateId: c.candidateId,
    })
    await expect.poll(async () => (await this.state())?.activeTab?.participantId ?? null).not.toBeNull()
    return (await this.state())!.activeTab!.participantId!
  }
}

export async function openVideo(context: BrowserContext, name: string, query = '') {
  const page = await context.newPage()
  await page.goto(`${FIXTURE}?name=${name}${query}`)
  await page.waitForFunction(() => (document.querySelector('video') as HTMLVideoElement).readyState >= 1)
  return page
}

export const video = {
  time: (p: Page) => p.evaluate(() => document.querySelector('video')!.currentTime),
  paused: (p: Page) => p.evaluate(() => document.querySelector('video')!.paused),
  play: (p: Page) => p.evaluate(() => document.querySelector('video')!.play()),
  pause: (p: Page) => p.evaluate(() => document.querySelector('video')!.pause()),
  seek: (p: Page, t: number) => p.evaluate(t => (document.querySelector('video')!.currentTime = t), t),
}

export async function expectInSync(a: Page, b: Page, offset: number, tolerance = 0.25) {
  await expect
    .poll(async () => {
      const [ta, tb] = await Promise.all([
        video.time(a),
        video.time(b),
      ])
      return Math.abs(ta - offset - tb)
    }, { timeout: 15_000 })
    .toBeLessThan(tolerance)
}
