import type { BrowserContext, Page } from '@playwright/test'
import type { Driver } from './helpers'
import { expect, openVideo, test, video } from './helpers'

async function openPlayer(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`chrome-extension://${extensionId}/player.html`)
  return page
}

/** Videos of the player that show a mirrored picture. */
function pictures(player: Page) {
  return player.evaluate(() => [
    ...document.querySelectorAll('video'),
  ].filter(v => v.srcObject && v.videoWidth > 0).length)
}

async function pair(context: BrowserContext, driver: Driver, offset: number | null = 10, query = ['', '']) {
  const a = await openVideo(context, 'main', query[0])
  const b = await openVideo(context, 'second', query[1])
  const anchor = await driver.add(a)
  const follower = await driver.add(b)
  if (offset !== null)
    await driver.send({ type: 'set-offset', participantId: follower, offset })
  return { a, b, anchor, follower }
}

/** Drag the middle of a slot by (dx, dy). */
async function drag(player: Page, slotId: string, dx: number, dy: number) {
  const box = (await player.locator(`[data-slot-id="${slotId}"]`).boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await player.mouse.move(x, y)
  await player.mouse.down()
  await player.mouse.move(x + dx, y + dy, { steps: 10 })
  await player.mouse.up()
}

const layoutButton = (player: Page) => player.getByRole('button', { name: 'Layout', exact: true })

test('shows the synced videos and controls their playback', async ({ context, driver, extensionId }) => {
  // The second video starts 10 s before the main one, so both play from the start.
  const { a, b } = await pair(context, driver, -10)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)

  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => video.paused(a)).toBe(false)
  await expect.poll(() => video.paused(b)).toBe(false)
  // The pictures keep coming while the videos play.
  const frames = () => player.evaluate(() => document.querySelector('video')!.getVideoPlaybackQuality().totalVideoFrames)
  const before = await frames()
  await expect.poll(frames).toBeGreaterThan(before + 2)

  await player.keyboard.press('k')
  await expect.poll(() => video.paused(a)).toBe(true)
  await expect.poll(() => video.paused(b)).toBe(true)

  // The timeline spans -10 to 120 s.
  await player.keyboard.press('5')
  await expect.poll(() => video.time(a)).toBeCloseTo(55, 0)
  await expect.poll(() => video.time(b)).toBeCloseTo(65, 0)

  await player.keyboard.press('>')
  await expect.poll(() => a.evaluate(() => document.querySelector('video')!.playbackRate)).toBe(1.25)
  await expect.poll(() => b.evaluate(() => document.querySelector('video')!.playbackRate)).toBe(1.25)
})

test('shows the subtitles of the videos, from tracks and from the page', async ({ context, driver, extensionId }) => {
  await pair(context, driver, 0, ['&subs=track', '&subs=dom'])
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  // Browsers pick the active cues of a paused video once its time changes.
  await driver.send({ type: 'seek', time: 9 })
  await expect(player.getByText('A longer subtitle & more')).toBeVisible()
  await expect(player.getByText('Page subtitle 0')).toBeVisible()

  await player.keyboard.press('c')
  await expect(player.getByText('A longer subtitle & more')).toBeHidden()
  await expect(player.getByText('Page subtitle 0')).toBeHidden()
})

test('dragging a video starts a layout that warns before closing and comes back once saved', async ({ context, driver, extensionId }) => {
  const { follower } = await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await expect(layoutButton(player)).toContainText('Auto')

  await drag(player, `auto:${follower}`, 120, 40)
  await expect(layoutButton(player)).toContainText('Untitled')

  let warned = false
  player.on('dialog', (dialog) => {
    warned = dialog.type() === 'beforeunload'
    void dialog.dismiss()
  })
  await player.close({ runBeforeUnload: true })
  await expect.poll(() => warned).toBe(true)
  expect(player.isClosed()).toBe(false)

  await player.keyboard.press('Control+s')
  const dialog = player.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Side by side')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(layoutButton(player)).toContainText('Side by side')
  const moved = await player.locator('[data-slot-id]').last().boundingBox()

  await player.reload()
  await expect(layoutButton(player)).toContainText('Side by side')
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  expect(await player.locator('[data-slot-id]').last().boundingBox()).toEqual(moved)
})

test('a video added to a saved layout without free slots gets a slot of its own', async ({ context, driver, extensionId }) => {
  const { follower } = await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await drag(player, `auto:${follower}`, 100, 0)
  await player.keyboard.press('Control+Shift+s')
  await player.getByRole('dialog').getByRole('textbox').fill('Two')
  await player.keyboard.press('Enter')
  await expect(layoutButton(player)).toContainText('Two')
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)

  await driver.add(await openVideo(context, 'third'))
  await expect(player.locator('[data-slot-id]')).toHaveCount(3)
  // The new slot is an unsaved change of the layout.
  await expect(layoutButton(player).locator('.bg-warning')).toHaveCount(1)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(3)
})

test('the editor adds and removes slots with undo, and removing a slot removes its video', async ({ context, driver, extensionId }) => {
  const { follower } = await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('e')
  await expect(player.getByRole('heading', { name: 'Layouts' })).toBeVisible()

  await player.getByRole('button', { name: 'Add slot' }).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(3)
  await expect(player.getByText('Empty')).toBeVisible()
  await player.keyboard.press('Control+z')
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)
  await player.keyboard.press('Control+Shift+z')
  await expect(player.locator('[data-slot-id]')).toHaveCount(3)

  await player.getByRole('button', { name: 'Remove slot' }).nth(1).click()
  await expect.poll(async () => (await driver.state())?.participants.some(p => p.id === follower)).toBe(false)
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)

  await player.keyboard.press('Escape')
  await expect(player.getByRole('heading', { name: 'Layouts' })).toBeHidden()
})

test('hovering a card highlights the video in every Unison UI', async ({ context, driver, extensionId }) => {
  const { anchor, follower } = await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)

  await driver.send({ type: 'hover', participantId: follower })
  await expect(player.locator(`[data-slot-id="auto:${follower}"] .ring-primary`)).toHaveCount(1)
  await driver.send({ type: 'hover', participantId: null })
  await expect(player.locator('.ring-primary')).toHaveCount(0)

  await player.mouse.move(600, 600)
  await player.getByText('Fixture main').first().hover()
  await expect.poll(async () => (await driver.state())?.highlighted).toBe(anchor)
})

test('a video awaiting its offset is started from the player and joins the timeline', async ({ context, driver, extensionId }) => {
  const { a, b, follower } = await pair(context, driver, null)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('k')
  await expect.poll(() => video.paused(a)).toBe(false)

  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await player.getByRole('button', { name: 'Play this video' }).click()
  await expect.poll(() => video.paused(b)).toBe(false)
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset ?? null).not.toBeNull()
})

test('the tabs send the pictures at the size they are shown at', async ({ context, driver, extensionId }) => {
  // The fixture is 320 × 180: shrink the player to under half of that, as smaller changes keep the encoder.
  const { a } = await pair(context, driver, 0)
  await video.play(a)
  const player = await openPlayer(context, extensionId)
  const widths = () => player.evaluate(() => [
    ...document.querySelectorAll('video'),
  ].map(v => v.videoWidth))
  await expect.poll(widths, { timeout: 15_000 }).toEqual([320, 320])

  await player.setViewportSize({ width: 300, height: 170 })
  await expect.poll(async () => Math.max(...await widths()), { timeout: 15_000 }).toBeLessThan(320)
  // Never fewer pixels than shown.
  await expect.poll(() => player.evaluate(() => [
    ...document.querySelectorAll('video'),
  ].every(v => v.videoWidth >= Math.floor(v.clientWidth * devicePixelRatio)))).toBe(true)
})

test('the popup opens one player tab', async ({ context, driver, extensionId }) => {
  await pair(context, driver)
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  const opened = context.waitForEvent('page')
  await popup.getByRole('button', { name: 'Open Unison Player' }).click()
  const player = await opened
  await expect(player).toHaveURL(/player\.html$/)

  const again = await context.newPage()
  await again.goto(`chrome-extension://${extensionId}/popup.html`)
  await again.getByRole('button', { name: 'Open Unison Player' }).click()
  await expect.poll(() => context.pages().filter(p => p.url().includes('player.html')).length).toBe(1)
})
