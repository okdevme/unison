import type { BrowserContext, Page } from '@playwright/test'
import type { Driver } from './helpers'
import { expect, openVideo, test } from './helpers'

/** Two videos in Unison; `drm` lists which ones are protected (`main`, `second`). */
async function pair(context: BrowserContext, driver: Driver, drm: ('main' | 'second')[]) {
  const a = await openVideo(context, 'main', drm.includes('main')
    ? '&drm=1'
    : '')
  const b = await openVideo(context, 'second', drm.includes('second')
    ? '&drm=1'
    : '')
  const anchor = await driver.add(a)
  const follower = await driver.add(b)
  await expect.poll(async () => (await driver.state())?.participants.filter(p => p.protected).length).toBe(drm.length)
  return { a, b, anchor, follower }
}

async function sidePanel(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  return page
}

const embedded = (page: Page) => page.locator('unison-player').count()
const playerTabs = (context: BrowserContext) => context.pages().filter(p => p.url().includes('player.html'))
const openButton = (page: Page, name = 'Open Unison Player') => page.getByRole('button', { name, exact: true })

const layoutButton = (page: Page) => page.getByRole('button', { name: 'Layout', exact: true })

/** A player in a tab of its own, with an unsaved layout started by moving a video. */
async function playerWithDraft(context: BrowserContext, extensionId: string, follower: string) {
  const player = await context.newPage()
  await player.setViewportSize({ width: 1280, height: 720 })
  await player.goto(`chrome-extension://${extensionId}/player.html`)
  await expect(layoutButton(player)).toContainText('Auto')
  const box = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  await player.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await player.mouse.down()
  await player.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 10 })
  await player.mouse.up()
  await expect(layoutButton(player)).toContainText('Untitled')
  return player
}

/** Names in the accessibility tree: the page player is in a closed shadow root, which locators don't see into. */
async function accessibleNames(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page)
  const { nodes } = await cdp.send('Accessibility.getFullAXTree') as { nodes: { name?: { value?: string } }[] }
  await cdp.detach()
  return nodes.map(n => n.name?.value ?? '').filter(Boolean)
}

test('a protected video is marked, and the player opens in its page unless asked for a separate tab', async ({ context, driver, extensionId }) => {
  const { a, anchor } = await pair(context, driver, ['main'])
  const panel = await sidePanel(context, extensionId)
  await expect(panel.getByLabel('Protected video', { exact: true })).toBeVisible()

  await openButton(panel).click()
  await expect.poll(() => embedded(a)).toBe(1)
  await expect.poll(async () => (await driver.state())?.player?.participantId).toBe(anchor)
  await expect(panel.getByLabel('Unison Player open in its page')).toBeVisible()
  await expect.poll(async () => (await accessibleNames(a)).includes('Unison Player')).toBe(true)

  // One player at a time: the separate tab takes over from the one in the page. The button is left out in the tab of
  // the player, which is active now.
  await expect(openButton(panel)).toBeHidden()
  await panel.bringToFront()
  const opened = context.waitForEvent('page')
  await panel.getByRole('button', { name: 'More ways to open' }).click()
  await panel.getByRole('menuitem', { name: 'Open in a separate tab' }).click()
  const player = await opened
  await expect(player).toHaveURL(/player\.html$/)
  await expect.poll(() => embedded(a)).toBe(0)
  await expect.poll(async () => (await driver.state())?.player?.participantId).toBeNull()
  await expect(panel.getByLabel('Protected video', { exact: true })).toBeVisible()

  // An open player is brought to the front, not opened again.
  await panel.bringToFront()
  await openButton(panel).click()
  await panel.waitForTimeout(500)
  expect(playerTabs(context)).toHaveLength(1)
  expect(await embedded(a)).toBe(0)
})

test('with several protected videos, the page to open the player in is asked first', async ({ context, driver, extensionId }) => {
  const { a, b, follower } = await pair(context, driver, ['main', 'second'])
  const panel = await sidePanel(context, extensionId)

  await openButton(panel, 'Open Unison Player…').click()
  const dialog = panel.getByRole('dialog')
  await expect(dialog).toContainText('Protected videos can\'t be shown in a separate tab')
  await dialog.getByRole('button', { name: /Fixture second/ }).click()
  await expect.poll(() => embedded(b)).toBe(1)
  expect(await embedded(a)).toBe(0)
  await expect.poll(async () => (await driver.state())?.player?.participantId).toBe(follower)

  // Open now: no question, the button brings it to the front.
  await panel.bringToFront()
  await openButton(panel).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await driver.state())?.activeTab?.title).toBe('Fixture second')

  // The tab of the player is told apart, to leave out the button there.
  await driver.subscribe(b)
  await expect.poll(async () => {
    const s = await driver.state()
    return s?.player?.tabId === s?.activeTab?.tabId
  }).toBe(true)
})

test('unsaved layouts move along with the player between its places', async ({ context, driver, extensionId }) => {
  const { a, anchor, follower } = await pair(context, driver, ['main'])
  let player = await playerWithDraft(context, extensionId, follower)

  // Into the page of the protected video: the tab closes without asking, its drafts go along.
  const closed = player.waitForEvent('close')
  await driver.send({ type: 'open-player', participantId: anchor })
  await closed
  await expect.poll(() => embedded(a)).toBe(1)
  await expect.poll(async () => (await accessibleNames(a)).some(n => n.includes('Untitled'))).toBe(true)

  // And back to a tab of its own.
  const opened = context.waitForEvent('page')
  await driver.send({ type: 'open-player' })
  player = await opened
  await expect(layoutButton(player)).toContainText('Untitled')
  await expect.poll(() => embedded(a)).toBe(0)
})

test('Escape closes the player in a page, asking first when layouts are unsaved', async ({ context, driver, extensionId }) => {
  const { a, anchor, follower } = await pair(context, driver, ['main'])
  await driver.send({ type: 'open-player', participantId: anchor })
  await expect.poll(() => embedded(a)).toBe(1)
  await a.bringToFront()
  await expect.poll(async () => (await accessibleNames(a)).includes('Close the player')).toBe(true)
  await a.keyboard.press('Escape')
  await expect.poll(() => embedded(a)).toBe(0)
  await expect.poll(async () => (await driver.state())?.player ?? null).toBeNull()

  // With a draft handed over from a separate tab, Escape asks before dropping it.
  const player = await playerWithDraft(context, extensionId, follower)
  const closed = player.waitForEvent('close')
  await driver.send({ type: 'open-player', participantId: anchor })
  await closed
  await expect.poll(() => embedded(a)).toBe(1)
  await a.bringToFront()
  await expect.poll(async () => (await accessibleNames(a)).includes('Close the player')).toBe(true)
  await a.keyboard.press('Escape')
  await expect.poll(async () => (await accessibleNames(a)).includes('Close the player?')).toBe(true)
  expect(await embedded(a)).toBe(1)
})
