import type { BrowserContext, Page } from '@playwright/test'
import type { Browser, browser as ExtensionApi } from 'wxt/browser'
import type { ViewState } from '../../src/core/protocol'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as base, chromium, expect } from '@playwright/test'

/** Available inside extension pages evaluated by the driver. */
declare const chrome: typeof ExtensionApi

const extensionPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.output/chrome-mv3')
const FIXTURE = 'http://localhost:4517/video.html'

const test = base.extend<{ context: BrowserContext, extensionId: string, driver: Driver }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        '--autoplay-policy=no-user-gesture-required',
      ],
    })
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

/** Talks to the background like the UI does. */
class Driver {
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

async function openVideo(context: BrowserContext, name: string) {
  const page = await context.newPage()
  await page.goto(`${FIXTURE}?name=${name}`)
  await page.waitForFunction(() => (document.querySelector('video') as HTMLVideoElement).readyState >= 1)
  return page
}

const video = {
  time: (p: Page) => p.evaluate(() => document.querySelector('video')!.currentTime),
  paused: (p: Page) => p.evaluate(() => document.querySelector('video')!.paused),
  play: (p: Page) => p.evaluate(() => document.querySelector('video')!.play()),
  pause: (p: Page) => p.evaluate(() => document.querySelector('video')!.pause()),
  seek: (p: Page, t: number) => p.evaluate(t => (document.querySelector('video')!.currentTime = t), t),
}

async function expectInSync(a: Page, b: Page, offset: number, tolerance = 0.25) {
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

test('syncs playback between two tabs', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second')

  const anchorId = await driver.add(a)
  const followerId = await driver.add(b)
  let state = (await driver.state())!
  expect(state.participants.find(p => p.id === anchorId)?.role).toBe('anchor')
  expect(state.participants.find(p => p.id === followerId)?.status).toBe('awaiting-offset')

  await driver.send({ type: 'set-offset', participantId: followerId, offset: 10 })
  await video.seek(a, 30)
  await expect.poll(() => video.time(b)).toBeCloseTo(20, 0)

  await video.play(a)
  await expect.poll(() => video.paused(b)).toBe(false)
  await expectInSync(a, b, 10)

  // control from the follower side
  await video.pause(b)
  await expect.poll(() => video.paused(a)).toBe(true)
  await video.seek(b, 50)
  await expect.poll(() => video.time(a)).toBeCloseTo(60, 0)
  await video.play(b)
  await expect.poll(() => video.paused(a)).toBe(false)
  await expectInSync(a, b, 10)

  // fine tuning
  await driver.send({ type: 'nudge', participantId: followerId, delta: 1 })
  await expectInSync(a, b, 11)

  // follower reload: reconnects and catches up
  await b.reload()
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === followerId)?.status, { timeout: 20_000 }).toBe('synced')
  await expectInSync(a, b, 11, 0.4)

  // closing the main tab resets everything
  await a.close()
  await expect.poll(async () => (await driver.state())?.participants.length).toBe(0)
  state = (await driver.state())!
  expect(state.phase).toBe('paused')
})

test('captures the offset when the second video is started during playback', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second')
  await driver.add(a)
  const followerId = await driver.add(b)

  await video.seek(a, 40)
  await video.play(a)
  await new Promise(r => setTimeout(r, 1000))
  await video.seek(b, 5)
  await video.play(b)

  await expect
    .poll(async () => (await driver.state())?.participants.find(p => p.id === followerId)?.offset ?? null)
    .not
    .toBeNull()
  const offset = (await driver.state())!.participants.find(p => p.id === followerId)!.offset!
  expect(offset).toBeGreaterThan(35)
  expect(offset).toBeLessThan(37)

  await video.pause(a)
  await expect.poll(() => video.paused(b)).toBe(true)
})

test('restores the last offset of a known pair until it is cleared', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second')
  await driver.add(a)
  const offsetOf = async (id: string) => (await driver.state())?.participants.find(p => p.id === id)?.offset ?? null

  let followerId = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: followerId, offset: 10 })
  await driver.send({ type: 'nudge', participantId: followerId, delta: 0.5 })
  await expect.poll(() => offsetOf(followerId)).toBe(10.5)
  await driver.send({ type: 'remove', participantId: followerId })
  await expect.poll(async () => (await driver.state())?.participants.length).toBe(1)

  await video.seek(a, 30)
  followerId = await driver.add(b)
  expect(await offsetOf(followerId)).toBe(10.5)
  await expectInSync(a, b, 10.5)

  await driver.send({ type: 'clear-offset', participantId: followerId })
  await expect.poll(() => offsetOf(followerId)).toBeNull()
  await driver.send({ type: 'remove', participantId: followerId })
  await expect.poll(async () => (await driver.state())?.participants.length).toBe(1)

  followerId = await driver.add(b)
  expect((await driver.state())!.participants.find(p => p.id === followerId)?.status).toBe('awaiting-offset')
})

test('pauses the others while one video buffers', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await context.newPage()
  await b.goto(`${FIXTURE}?name=slow&slow=1`)
  await b.waitForFunction(() => (document.querySelector('video') as HTMLVideoElement).readyState >= 1)
  await driver.add(a)
  const followerId = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: followerId, offset: 0 })

  await video.play(a)
  await expectInSync(a, b, 0)

  // Jump far ahead: the slow video has to wait for data, the main one must wait for it.
  await video.seek(a, 100)
  await expect.poll(() => video.paused(a), { timeout: 5000 }).toBe(true)
  const heldAt = await video.time(a)
  expect(heldAt).toBeGreaterThan(99)
  expect(heldAt).toBeLessThan(101.5)

  await expect.poll(() => video.paused(a), { timeout: 15_000 }).toBe(false)
  await expect.poll(() => video.paused(b)).toBe(false)
  await expectInSync(a, b, 0)
})

test('highlight follows hover, disappears on add and never collapses into the corner', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const overlay = (p: Page) =>
    p.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-unison-highlight]')
      return el
        ? { display: el.style.display, width: el.getBoundingClientRect().width }
        : null
    })

  await driver.subscribe(a)
  await expect.poll(async () => (await driver.state())?.activeTab?.candidates.length ?? 0).toBeGreaterThan(0)
  const c = (await driver.state())!.activeTab!.candidates[0]
  await driver.send({
    type: 'highlight',
    tabId: c.tabId,
    frameId: c.frameId,
    candidateId: c.candidateId,
  })
  await expect.poll(() => overlay(a)).toMatchObject({ display: 'block', width: 640 })

  // Hidden target: no stray box at 0,0.
  await a.evaluate(() => (document.querySelector('video')!.style.display = 'none'))
  await expect.poll(async () => (await overlay(a))?.display).toBe('none')
  await a.evaluate(() => (document.querySelector('video')!.style.display = ''))
  await expect.poll(async () => (await overlay(a))?.display).toBe('block')

  // Adding the hovered video clears the highlight even without a mouseleave.
  await driver.send({
    type: 'add',
    tabId: c.tabId,
    frameId: c.frameId,
    candidateId: c.candidateId,
  })
  await expect.poll(() => overlay(a)).toBeNull()
})

test('seeking a playing video into an unbuffered range moves everyone there', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await context.newPage()
  await b.goto(`${FIXTURE}?name=slow&slow=1`)
  await b.waitForFunction(() => (document.querySelector('video') as HTMLVideoElement).readyState >= 1)
  await driver.add(a)
  const followerId = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: followerId, offset: 5 })

  await video.play(a)
  await expectInSync(a, b, 5)

  // The slow server answers seeks after 2.5 s: well past the buffering grace period.
  await video.seek(b, 90)
  await expect.poll(() => video.time(a), { timeout: 5000 }).toBeGreaterThan(94)
  for (let i = 0; i < 10; i++) {
    expect(await video.time(b)).toBeGreaterThan(89.5)
    await new Promise(r => setTimeout(r, 300))
  }
  await expect.poll(() => video.paused(b), { timeout: 15_000 }).toBe(false)
  await expect.poll(() => video.paused(a)).toBe(false)
  await expectInSync(a, b, 5)
  expect(await video.time(b)).toBeGreaterThan(90)
})
