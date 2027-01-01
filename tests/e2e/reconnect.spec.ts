import type { BrowserContext, Page } from '@playwright/test'
import type { PictureCanvas } from '@/player/pictures/picture'
import { expect, expectInSync, FIXTURE, openVideo, test, video } from './helpers'

/** A page with a video like Blind Wave's: in a frame of another site, loaded only once played, from a server with CORS. */
async function openEmbed(context: BrowserContext, query = '') {
  const page = await context.newPage()
  await page.goto(`${FIXTURE}?embed=1&lazy=1&xorigin=cors&name=embed${query}`)
  return page
}

/** The video in the page's frame, once the frame is there. */
async function inFrame<T>(page: Page, read: (video: HTMLVideoElement) => T) {
  const frame = page.frames().find(f => f !== page.mainFrame())
  return frame?.locator('video').evaluate(read, undefined, { timeout: 5000 }).catch(() => null) ?? null
}

async function openPlayer(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`chrome-extension://${extensionId}/player.html`)
  return page
}

function framesShown(player: Page) {
  return player.evaluate(() =>
    Math.max(0, ...[
      ...document.querySelectorAll('canvas:not([data-stage])'),
    ].map(c => (c as PictureCanvas).framesShown)))
}

test('a video its page loads only once played shows before that, and again after its tab reloads', async ({ context, driver, extensionId }) => {
  const page = await openEmbed(context)
  expect(await inFrame(page, v => [v.readyState, v.preload])).toEqual([0, 'none'])
  await driver.add(page)
  const main = async () => (await driver.state())!.participants[0]
  await expect.poll(async () => (await main()).duration).toBeCloseTo(120, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => framesShown(player), { timeout: 15_000 }).toBeGreaterThan(0)
  await driver.send({ type: 'seek', time: 30 })
  await expect.poll(async () => (await main()).time).toBeCloseTo(30, 0)

  await page.reload()
  await expect.poll(() => inFrame(page, v => v.currentTime)).toBeCloseTo(30, 0)
  await expect.poll(async () => (await main()).status).toBe('synced')
  await expect.poll(() => framesShown(player), { timeout: 15_000 }).toBeGreaterThan(0)
  // Left as the page has it.
  expect(await inFrame(page, v => [v.preload, v.paused])).toEqual(['none', true])

  // Playing, it plays on.
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(async () => (await main()).time).toBeGreaterThan(31)
  await page.reload()
  await expect.poll(async () => (await main()).status).toBe('disconnected')
  await expect.poll(async () => (await main()).status).toBe('synced')
  await expect.poll(() => inFrame(page, v => v.paused)).toBe(false)
  const shown = await framesShown(player)
  await expect.poll(() => framesShown(player), { timeout: 15_000 }).toBeGreaterThan(shown + 5)
  expect((await main()).time).toBeLessThan(45)
})

test('the picture of a video comes back while others play and nobody touches the player', async ({ context, driver, extensionId }) => {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second')
  await driver.add(a)
  const second = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: second, offset: 0 })
  const player = await openPlayer(context, extensionId)
  /** The pictures shown, each as whether it is one yet. */
  const pictures = () => player.evaluate(() => [
    ...document.querySelectorAll('[data-slot-id]'),
  ].map(tile => ((tile.querySelector('canvas:not([data-stage])') as PictureCanvas | null)?.framesShown ?? 0) > 0))
  await expect.poll(pictures, { timeout: 15_000 }).toEqual([true, true])
  await driver.send({ type: 'play' })
  // The controls go, and with them the videos that have nothing to show.
  await expect(player.getByText('Unison Player').locator('..')).toHaveCSS('opacity', '0', { timeout: 10_000 })

  await b.reload()
  await expect.poll(pictures).toEqual([true])
  await expect.poll(pictures, { timeout: 15_000 }).toEqual([true, true])
})

test('a video to be clicked in its page first is pointed to, and joins once it was', async ({ context, driver, extensionId }) => {
  const page = await context.newPage()
  await page.goto(`${FIXTURE}?name=click&click=1`)
  const start = () => page.locator('#start').click()
  await driver.add(page)
  const main = async () => (await driver.state())!.participants[0]
  await start()
  await expect.poll(async () => (await main()).time).toBeGreaterThan(1)
  await driver.send({ type: 'pause' })
  await driver.send({ type: 'seek', time: 50 })
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => framesShown(player), { timeout: 15_000 }).toBeGreaterThan(0)

  await page.reload()
  await player.bringToFront()
  await expect(player.getByText('Reconnecting…')).toBeVisible()
  await player.getByRole('button', { name: 'Go to tab' }).click({ timeout: 15_000 })
  await expect.poll(async () => (await driver.state())!.activeTab!.title).toBe('Fixture click')
  await start()
  await expect.poll(async () => (await main()).status).toBe('synced')
  await expect.poll(() => page.evaluate(() => {
    const v = document.querySelector('video')!
    return [
      v.paused,
      Math.round(v.currentTime),
    ]
  })).toEqual([true, 50])
  await expect.poll(() => framesShown(player), { timeout: 15_000 }).toBeGreaterThan(0)
})

test('a frame that hangs as its tab reloads leaves no video behind', async ({ context, driver }) => {
  const page = await openEmbed(context)
  await driver.subscribe(page)
  const listed = async () => (await driver.state())?.activeTab?.candidates.map(c => c.frameId) ?? []
  await expect.poll(async () => (await listed()).length).toBe(1)
  const [before] = await listed()
  // Its page gets to run nothing any more, 'pagehide' included.
  await inFrame(page, () => void setTimeout(() => {
    const until = Date.now() + 4000
    while (Date.now() < until);
  }, 50))
  await page.waitForTimeout(200)
  await page.reload()
  await expect.poll(async () => (await listed()).find(id => id !== before)).toBeDefined()
  await expect.poll(listed).not.toContain(before)
  await page.waitForTimeout(2000)
  expect(await listed()).toHaveLength(1)
})

test('of several equally long videos their page loads only once played, the same one is found after a reload', async ({ context, driver }) => {
  const page = await context.newPage()
  await page.goto(`${FIXTURE}?name=main&twin=1&lazy=1`)
  await driver.subscribe(page)
  await expect.poll(async () => (await driver.state())?.activeTab?.candidates.length).toBe(2)
  const twin = (await driver.state())!.activeTab!.candidates.find(c => c.width === 480)!
  await driver.send({
    type: 'add',
    tabId: twin.tabId,
    frameId: twin.frameId,
    candidateId: twin.candidateId,
  })
  await expect.poll(async () => (await driver.state())?.participants[0]?.duration).toBeCloseTo(120, 0)
  await driver.send({ type: 'seek', time: 42 })
  const times = () => page.evaluate(() => Array.from(document.querySelectorAll('video')).map(v => Math.round(v.currentTime)))
  await expect.poll(times).toEqual([0, 42])

  await page.reload()
  await expect.poll(times, { timeout: 15_000 }).toEqual([0, 42])
})

test('a page Unison loads the video of that puts it where it was left doesn\'t move the others', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await context.newPage()
  await b.goto(`${FIXTURE}?name=second&lazy=1&restores=45`)
  await driver.add(a)
  const second = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: second, offset: 0 })
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === second)?.offset).toBe(0)
  await driver.send({ type: 'seek', time: 20 })
  await expect.poll(() => video.time(b)).toBeCloseTo(20, 0)

  // Nothing may be evaluated in the page from here on: that counts as the user's gesture.
  await b.reload()
  await expect.poll(async () => (await driver.state())?.participants.every(p => p.status === 'synced'), { timeout: 10_000 }).toBe(true)
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 200))
    expect((await driver.state())?.phase).toBe('paused')
    expect(await video.time(a)).toBeCloseTo(20, 0)
  }
  expect(await video.time(b)).toBeCloseTo(20, 0)
  expect(await video.paused(b)).toBe(true)
})

test('a muted video has its sound settings again after a reload, and plays on as its tab is left', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second', '&hides=1')
  await driver.add(a)
  const second = await driver.add(b)
  const status = async () => (await driver.state())?.participants.find(p => p.id === second)?.status
  await driver.send({ type: 'set-offset', participantId: second, offset: 0 })
  await driver.send({
    type: 'set-volume',
    participantId: second,
    volume: 0.3,
    muted: true,
  })
  await driver.send({ type: 'play' })
  await expectInSync(a, b, 0)

  await b.reload()
  await expect.poll(status).toBe('disconnected')
  await expect.poll(status).toBe('synced')
  await b.evaluate(() => (window as unknown as { switchTab: (hidden: boolean) => void }).switchTab(true))
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 200))
    expect((await driver.state())?.phase).not.toBe('paused')
    expect(await video.paused(a)).toBe(false)
  }
  await expectInSync(a, b, 0)
  // Made to pass for heard, by a volume nobody hears or sees.
  const sound = await b.evaluate(() => {
    const { volume, muted } = document.querySelector('video')!
    return { volume: Math.round(volume * 1000) / 1000, muted }
  })
  expect(sound).toEqual({ volume: 0.3, muted: true })
})

test.describe('where videos play only once clicked', () => {
  test.use({ autoplay: false })

  test('a video playing as its tab reloads waits for a click in the player, and goes on where it was', async ({ context, driver, extensionId }) => {
    const page = await openEmbed(context, '&sound=1')
    await driver.add(page)
    const main = async () => (await driver.state())!.participants[0]
    const player = await openPlayer(context, extensionId)
    await expect.poll(() => framesShown(player), { timeout: 15_000 }).toBeGreaterThan(0)
    await player.getByRole('button', { name: 'Play', exact: true }).click()
    // A click in the player counts in the video's page too, for 5 s.
    await expect.poll(async () => (await main()).time, { timeout: 15_000 }).toBeGreaterThan(6)

    await page.reload()
    // Not asked of the player: what Playwright evaluates in a page counts as a click there.
    await expect.poll(async () => (await main()).status, { timeout: 15_000 }).toBe('blocked')
    const notice = player.getByText('The browser needs a click to play this video.')
    await expect(notice).toBeVisible()
    const { timeline } = (await driver.state())!
    await player.waitForTimeout(3000)
    await expect(notice).toBeVisible()
    expect((await driver.state())!.timeline).toBeCloseTo(timeline, 1)

    await player.locator('[data-slot-id]').getByRole('button', { name: 'Play' }).click()
    await expect(notice).toBeHidden()
    await expect.poll(() => inFrame(page, v => v.paused)).toBe(false)
    await expect.poll(async () => (await main()).time).toBeGreaterThan(timeline + 0.5)
    expect((await main()).time).toBeLessThan(timeline + 6)
  })

  test('a video clicked for that shows an ad first goes on where it was afterwards', async ({ context, driver }) => {
    const page = await context.newPage()
    await page.goto(`${FIXTURE}?name=main&sound=1&preroll=5`)
    await driver.add(page)
    const main = async () => (await driver.state())!.participants[0]
    const phase = async () => (await driver.state())!.phase
    await page.evaluate(() => void document.querySelector('video')!.play())
    await expect.poll(async () => (await main()).status, { timeout: 10_000 }).toBe('interrupted')
    await expect.poll(phase, { timeout: 15_000 }).toBe('playing')
    await expect.poll(async () => (await main()).time).toBeGreaterThan(3)

    await page.reload()
    await expect.poll(async () => (await main()).status, { timeout: 15_000 }).toBe('blocked')
    const { timeline } = (await driver.state())!
    await driver.page.locator('body').click({
      position: { x: 2, y: 2 },
    })
    await driver.send({ type: 'unblock', participantId: (await main()).id })
    await expect.poll(async () => (await main()).status, { timeout: 10_000 }).toBe('interrupted')
    expect((await driver.state())!.timeline).toBeLessThan(timeline + 3)
    await expect.poll(phase, { timeout: 15_000 }).toBe('playing')
    await expect.poll(async () => (await main()).status).toBe('synced')
    await page.waitForTimeout(1500)
    expect(await phase()).toBe('playing')
    expect((await driver.state())!.timeline).toBeGreaterThan(timeline + 0.5)
    expect((await driver.state())!.timeline).toBeLessThan(timeline + 12)
  })
})
