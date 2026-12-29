import type { BrowserContext, Locator, Page } from '@playwright/test'
import type { Buffer } from 'node:buffer'
import type { browser as ExtensionApi } from 'wxt/browser'
import type { Driver } from './helpers'
import type { PictureCanvas } from '@/player/pictures/picture'
import { expect, expectInSync, openVideo, takeBitmaps, test, video } from './helpers'

declare const chrome: typeof ExtensionApi

/** `bitmaps`: see `takeBitmaps`, as the machine has it if left out. */
async function openPlayer(context: BrowserContext, extensionId: string, bitmaps?: boolean) {
  const page = await context.newPage()
  if (bitmaps !== undefined)
    await takeBitmaps(page, bitmaps)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`chrome-extension://${extensionId}/player.html`)
  return page
}

/** Canvases of the player that show a mirrored picture. */
function pictures(player: Page) {
  return player.evaluate(() => [
    ...document.querySelectorAll('canvas:not([data-stage])'),
  ].filter(c => (c as PictureCanvas).framesShown > 0).length)
}

/** Frames shown so far by the first picture of the player. */
function framesShown(player: Page) {
  return player.evaluate(() => (document.querySelector('canvas:not([data-stage])') as PictureCanvas).framesShown)
}

/** Opacity of the picture of a video in the player. */
function tileOpacity(player: Page, participantId: string) {
  return player.locator(`[data-slot-id="auto:${participantId}"] > div`).first().evaluate(el => getComputedStyle(el).opacity)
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

/** Drag a slot by (dx, dy), from its middle unless `at` (fractions of its size) says otherwise. */
async function drag(player: Page, slotId: string, dx: number, dy: number, at = { x: 0.5, y: 0.5 }) {
  const box = (await player.locator(`[data-slot-id="${slotId}"]`).boundingBox())!
  const x = box.x + box.width * at.x
  const y = box.y + box.height * at.y
  await player.mouse.move(x, y)
  await player.mouse.down()
  await player.mouse.move(x + dx, y + dy, { steps: 10 })
  await player.mouse.up()
}

/** Drag `handle` with the mouse and drop it over `target`. */
async function dragBy(player: Page, handle: Locator, target: Locator) {
  const from = (await handle.boundingBox())!
  const to = (await target.boundingBox())!
  await player.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await player.mouse.down()
  await player.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 })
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
  const before = await framesShown(player)
  await expect.poll(() => framesShown(player)).toBeGreaterThan(before + 2)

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
  await expect(player.getByText('Page subtitle 0', { exact: true })).toBeVisible()

  await player.keyboard.press('c')
  await expect(player.getByText('A longer subtitle & more')).toBeHidden()
  await expect(player.getByText('Page subtitle 0', { exact: true })).toBeHidden()
})

/** How the page's video element loads its video. */
function loading(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector('video')!
    return {
      crossOrigin: v.crossOrigin,
      preload: v.getAttribute('preload'),
      error: v.error?.code ?? null,
    }
  })
}

test('shows a cross-origin video whose server allows CORS, loaded again where it was', async ({ context, driver, extensionId }) => {
  const { a, b } = await pair(context, driver, 0, ['&xorigin=cors&preload=none', ''])
  await driver.send({ type: 'seek', time: 30 })
  await expect.poll(() => video.time(a)).toBeCloseTo(30, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  // Loaded with CORS, paused where it was, and the page's own preload kept.
  expect(await loading(a)).toEqual({ crossOrigin: 'anonymous', preload: 'none', error: null })
  expect(await video.paused(a)).toBe(true)
  expect(await video.time(a)).toBeCloseTo(30, 0)
  await expect(player.getByText('This site doesn\'t let other tabs show its video')).toBeHidden()

  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => video.paused(a)).toBe(false)
  const before = await framesShown(player)
  await expect.poll(() => framesShown(player)).toBeGreaterThan(before + 2)
  await expectInSync(a, b, 0)
})

test('a playing cross-origin video plays on once loaded again with CORS', async ({ context, driver, extensionId }) => {
  const { a, b } = await pair(context, driver, 0, ['&xorigin=cors', ''])
  await driver.send({ type: 'seek', time: 20 })
  await driver.send({ type: 'play' })
  await expect.poll(() => video.time(a)).toBeGreaterThan(21)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  expect((await loading(a)).crossOrigin).toBe('anonymous')
  // Not taken for a pause or seek of the user's: the session plays on, and the video with it.
  await expect.poll(() => video.paused(a)).toBe(false)
  expect(await video.time(a)).toBeGreaterThan(21)
  await expect.poll(async () => (await driver.state())?.phase).toBe('playing')
  await expectInSync(a, b, 0)
})

test('a cross-origin video whose server doesn\'t allow CORS can only be watched in its tab', async ({ context, driver, extensionId }) => {
  const { a } = await pair(context, driver, 0, ['&xorigin=1', ''])
  await driver.send({ type: 'seek', time: 30 })
  const player = await openPlayer(context, extensionId)
  await expect(player.getByText('This site doesn\'t let other tabs show its video')).toBeVisible({ timeout: 15_000 })
  // Left as the page loaded it.
  expect(await loading(a)).toEqual({ crossOrigin: null, preload: 'auto', error: null })
  expect(await video.time(a)).toBeCloseTo(30, 0)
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

test('the editor adds, reorders and removes slots with undo, and a removed slot frees its video', async ({ context, driver, extensionId }) => {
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

  const cards = player.locator('[data-video-target]')
  await dragBy(player, cards.nth(0).getByLabel('Drag to reorder the slots'), cards.nth(1))
  await expect(cards.nth(0)).toContainText('Fixture second')
  await expect(cards.nth(1)).toContainText('Fixture main')

  await player.getByRole('button', { name: 'Remove slot' }).nth(2).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)
  await player.getByRole('button', { name: 'Remove slot' }).nth(0).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(1)
  expect((await driver.state())?.participants.some(p => p.id === follower)).toBe(true)
  await player.getByRole('button', { name: 'Add slot' }).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)

  await player.keyboard.press('Escape')
  await expect(player.getByRole('heading', { name: 'Layouts' })).toBeHidden()
})

test('hovering a card highlights the video in every Unison UI', async ({ context, driver, extensionId }) => {
  const { anchor, follower } = await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)

  await driver.send({ type: 'hover', participantId: follower })
  await expect(player.locator(`[data-slot-id="auto:${follower}"] .border-3`)).toHaveCount(1)
  await driver.send({ type: 'hover', participantId: null })
  await expect(player.locator('.ring-primary')).toHaveCount(0)

  await player.mouse.move(600, 600)
  await player.getByRole('button', { name: 'Videos', exact: true }).click()
  await player.locator('[data-slot="popover-content"]').getByText('Fixture main').hover()
  await expect.poll(async () => (await driver.state())?.highlighted).toBe(anchor)
})

test('a video awaiting its offset is started from the player and joins the timeline', async ({ context, driver, extensionId }) => {
  const { a, b, follower } = await pair(context, driver, null)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('k')
  await expect.poll(() => video.paused(a)).toBe(false)

  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  // The card shown over the hovered video, not the player controls (whose label may still read Play).
  const card = player.locator('.pointer-events-auto', { hasText: 'Fixture second' })
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await card.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => video.paused(b)).toBe(false)
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset ?? null).not.toBeNull()
})

test('the card of a hovered video keeps the controls shown while the pointer rests on it', async ({ context, driver, extensionId }) => {
  const { a, follower } = await pair(context, driver, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('k')
  await expect.poll(() => video.paused(a)).toBe(false)

  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  const card = player.getByText('Fixture second')
  await expect(card).toBeVisible()
  await card.hover()
  await player.waitForTimeout(3500)
  await expect(card).toBeVisible()

  // Resting on the video itself lets the controls hide.
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height - 20)
  await expect(card).toBeHidden({ timeout: 5000 })
})

test('inactive videos are faded with the controls, and left out of Auto without them', async ({ context, driver, extensionId }) => {
  const { a, anchor, follower } = await pair(context, driver, null)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('k')
  await expect.poll(() => video.paused(a)).toBe(false)

  // The video awaiting its offset takes no part in the sync.
  await player.mouse.move(640, 5)
  await expect.poll(() => tileOpacity(player, follower)).toBe('0.4')
  expect(await tileOpacity(player, anchor)).toBe('1')
  const main = player.locator(`[data-slot-id="auto:${anchor}"]`)
  const shared = (await main.boundingBox())!.width

  // Once the controls hide, the main video takes the place of the inactive one.
  await expect(player.locator(`[data-slot-id="auto:${follower}"]`)).toHaveCount(0, { timeout: 5000 })
  await expect.poll(async () => (await main.boundingBox())!.width).toBeGreaterThan(shared + 100)

  // Any activity brings it back, faded.
  await player.mouse.move(640, 15)
  await expect.poll(() => tileOpacity(player, follower)).toBe('0.4')
  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await expect.poll(() => tileOpacity(player, follower)).toBe('1')
})

test('the page of a player left alone doesn\'t change while videos play', async ({ context, driver, extensionId }) => {
  await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await driver.send({ type: 'play' })
  const timeline = player.getByRole('slider', { name: 'Timeline' })
  const bar = player.locator('.z-40', { has: timeline })
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 10_000 })
  const changes = await player.evaluate(() => new Promise<string[]>((resolve) => {
    const seen: string[] = []
    const observer = new MutationObserver((records) => {
      for (const { type, target, attributeName } of records) {
        const element = target instanceof Element
          ? target
          : target.parentElement!
        seen.push(`${type} ${attributeName ?? ''} ${element.outerHTML.slice(0, 200)}`)
      }
    })
    observer.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    setTimeout(() => {
      observer.disconnect()
      resolve(seen)
    }, 2000)
  }))
  expect(changes).toEqual([])

  // The playhead rests meanwhile, and is where it belongs as soon as the controls show again.
  const rested = Number(await timeline.getAttribute('aria-valuenow'))
  await player.mouse.move(300, 300)
  await expect(bar).toHaveCSS('opacity', '1')
  expect(Number(await timeline.getAttribute('aria-valuenow'))).toBeGreaterThan(rested + 1)
})

test('the card of a hovered video hides and unhides it', async ({ context, driver, extensionId }) => {
  const { follower } = await pair(context, driver, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)

  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  const hover = () => player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await hover()
  await player.getByRole('button', { name: 'Hide', exact: true }).click()
  // Shown in full while hovered, faded once the pointer leaves.
  expect(await tileOpacity(player, follower)).toBe('1')
  await player.mouse.move(640, 5)
  await expect.poll(() => tileOpacity(player, follower)).toBe('0.4')

  await hover()
  await player.getByRole('button', { name: 'Unhide', exact: true }).click()
  await player.mouse.move(640, 5)
  await expect.poll(() => tileOpacity(player, follower)).toBe('1')
})

test('the card of a hovered video stays over its tooltips and follows the pointer after a click', async ({ context, driver, extensionId }) => {
  const { anchor, follower } = await pair(context, driver, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  const cardOf = (name: string) => player.locator('.pointer-events-auto', { hasText: name })
  const center = async (slotId: string) => {
    const box = (await player.locator(`[data-slot-id="${slotId}"]`).boundingBox())!
    return [box.x + box.width / 2, box.y + box.height / 2] as const
  }

  await player.mouse.move(...await center(`auto:${follower}`))
  const card = cardOf('Fixture second')
  // A tooltip shown over the card takes no pointer: moving onto it does not hide the card.
  await card.getByRole('slider', { name: 'Volume' }).hover()
  const tip = (await player.locator('[data-slot="tooltip-content"]').boundingBox())!
  // Records whether a card is shown after every DOM change, to catch it flashing away and back.
  await player.evaluate(() => {
    const w = window as unknown as { cardShown: boolean[] }
    w.cardShown = []
    new MutationObserver(() => w.cardShown.push(!!document.querySelector('.pointer-events-auto')))
      .observe(document.body, { childList: true, subtree: true })
  })
  await player.mouse.move(tip.x + tip.width / 2, tip.y + tip.height / 2, { steps: 5 })
  await player.mouse.move(tip.x + tip.width / 2 + 2, tip.y + tip.height / 2 + 1, { steps: 5 })
  await player.waitForTimeout(200)
  expect(await player.evaluate(() => (window as unknown as { cardShown: boolean[] }).cardShown)).not.toContain(false)
  await expect(card).toBeVisible()

  // A clicked button keeps the focus; the card it is in still gives way to the next hovered video's card.
  await card.getByRole('button', { name: 'Pause', exact: true }).click()
  await player.mouse.move(...await center(`auto:${anchor}`))
  await expect(cardOf('Fixture main')).toBeVisible()
  await expect(card).toHaveCount(0)
})

test('a synced video is paused apart from the others and joins the timeline when played again', async ({ context, driver, extensionId }) => {
  const { a, b, follower } = await pair(context, driver, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('k')
  await expect.poll(() => video.paused(b)).toBe(false)

  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  // The card shown over the hovered video, not the player controls.
  const card = player.locator('.pointer-events-auto', { hasText: 'Fixture second' })
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await card.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => video.paused(b)).toBe(true)
  await expect(card.getByText('Paused', { exact: true })).toBeVisible()
  const status = async () => (await driver.state())?.participants.find(p => p.id === follower)?.status
  await expect.poll(status).toBe('paused')
  expect((await driver.state())!.participants.find(p => p.id === follower)!.offset).toBe(0)
  // The others keep playing.
  const before = await video.time(a)
  await expect.poll(() => video.time(a)).toBeGreaterThan(before + 1)
  expect(await video.paused(a)).toBe(false)
  // Paused videos are inactive: faded once the pointer leaves.
  await player.mouse.move(640, 5)
  await expect.poll(() => tileOpacity(player, follower)).toBe('0.4')

  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await card.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(status).toBe('synced')
  await expectInSync(a, b, 0)

  // Playing it in its own tab brings it back as well.
  await driver.send({ type: 'set-paused', participantId: follower, paused: true })
  await expect.poll(() => video.paused(b)).toBe(true)
  await player.waitForTimeout(1500)
  await video.play(b)
  await expect.poll(status).toBe('synced')
  await expectInSync(a, b, 0)
  expect(await video.paused(a)).toBe(false)
})

test('sets the sound of a video from its card', async ({ context, driver, extensionId }) => {
  const { a, b, anchor, follower } = await pair(context, driver, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  const sound = () => b.evaluate(() => {
    const v = document.querySelector('video')!
    return {
      volume: Math.round(v.volume * 100),
      muted: v.muted,
    }
  })

  // The main video has one too.
  const main = (await player.locator(`[data-slot-id="auto:${anchor}"]`).boundingBox())!
  await player.mouse.move(main.x + main.width / 2, main.y + main.height / 2)
  await expect(player.locator('.pointer-events-auto', { hasText: 'Fixture main' }).getByRole('slider', { name: 'Volume' })).toBeVisible()

  const tile = (await player.locator(`[data-slot-id="auto:${follower}"]`).boundingBox())!
  const card = player.locator('.pointer-events-auto', { hasText: 'Fixture second' })
  await player.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  const slider = card.getByRole('slider', { name: 'Volume' })
  // The fixtures start muted: the slider shows 0 and the icon unmutes at the level the video had.
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await card.getByRole('button', { name: 'Unmute', exact: true }).click()
  await expect.poll(sound).toEqual({ volume: 100, muted: false })
  await expect(slider).toHaveAttribute('aria-valuenow', '100')

  // A click on the track sets the level and shows it above the thumb.
  const track = (await card.locator('[data-slot="slider"]').boundingBox())!
  await player.mouse.click(track.x + track.width * 0.25, track.y + track.height / 2)
  await expect.poll(async () => Math.abs((await sound()).volume - 25)).toBeLessThanOrEqual(2)
  const level = Number(await slider.getAttribute('aria-valuenow'))
  await expect(player.getByRole('tooltip')).toHaveText(`${level}%`)

  // Arrows step by 5 % and do not seek the player.
  const timeline = async () => (await driver.state())!.timeline
  const before = await timeline()
  await slider.focus()
  await player.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await sound()).volume).toBe(level - 5)
  await player.keyboard.press('ArrowRight')
  await player.keyboard.press('ArrowRight')
  await expect.poll(async () => (await sound()).volume).toBe(level + 5)
  expect(await timeline()).toBe(before)
  expect(await video.time(a)).toBe(before)

  // Changes made in the tab show up in the card.
  await b.evaluate(() => (document.querySelector('video')!.volume = 0.6))
  await expect(slider).toHaveAttribute('aria-valuenow', '60')

  await card.getByRole('button', { name: 'Mute', exact: true }).click()
  await expect.poll(sound).toEqual({ volume: 60, muted: true })
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  // Dragging a muted video above 0 unmutes it.
  await player.mouse.click(track.x + track.width * 0.5, track.y + track.height / 2)
  await expect.poll(async () => (await sound()).muted).toBe(false)

  // The video list has one for each video, but none for a disconnected one.
  const panel = await context.newPage()
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  await expect(panel.getByRole('slider', { name: 'Volume' })).toHaveCount(2)
  await b.goto('about:blank')
  await expect.poll(async () => (await driver.state())!.participants.find(p => p.id === follower)?.status).toBe('disconnected')
  await expect(panel.getByRole('slider', { name: 'Volume' })).toHaveCount(1)
})

test('the tabs send the pictures at the size they are shown at', async ({ context, driver, extensionId }) => {
  // The fixture is 320 × 180: shrink the player to under half of that, as smaller changes keep the encoder.
  const { a } = await pair(context, driver, 0)
  await video.play(a)
  const player = await openPlayer(context, extensionId)
  const widths = () => player.evaluate(() => [
    ...document.querySelectorAll('canvas:not([data-stage])'),
  ].map(c => (c as PictureCanvas).frameWidth))
  await expect.poll(widths, { timeout: 15_000 }).toEqual([320, 320])

  await player.setViewportSize({ width: 300, height: 170 })
  await expect.poll(async () => Math.max(...await widths()), { timeout: 15_000 }).toBeLessThan(320)
  // Never fewer pixels than shown.
  await expect.poll(() => player.evaluate(() => [
    ...document.querySelectorAll('canvas:not([data-stage])'),
  ].every(c => (c as PictureCanvas).frameWidth >= Math.floor(c.clientWidth * devicePixelRatio)))).toBe(true)
})

/** A player that counts the WebRTC connections it makes. */
async function openPlayerCountingConnections(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.addInitScript(() => {
    const counted = window as unknown as { connections: number }
    counted.connections = 0
    const Base = RTCPeerConnection
    window.RTCPeerConnection = class extends Base {
      constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
        super(...args)
        counted.connections++
      }
    }
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`chrome-extension://${extensionId}/player.html`)
  return page
}

const connections = (player: Page) => player.evaluate(() => (window as unknown as { connections: number }).connections)
const relays = (page: Page) => page.evaluate(() => document.querySelectorAll('unison-relay').length)

test('the tabs send their pictures as frames through a relay, not over WebRTC', async ({ context, driver, extensionId }) => {
  const { a, b } = await pair(context, driver, 0)
  await video.play(a)
  const player = await openPlayerCountingConnections(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  const before = await framesShown(player)
  await expect.poll(() => framesShown(player)).toBeGreaterThan(before + 2)
  expect(await connections(player)).toBe(0)
  expect([await relays(a), await relays(b)]).toEqual([1, 1])
})

test('frames the page keeps from the player go over WebRTC instead', async ({ context, driver, extensionId }) => {
  const { a } = await pair(context, driver, 0)
  await video.play(a)
  const player = await openPlayerCountingConnections(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  // The page takes the relay out: the tab gives up on it and offers WebRTC.
  await a.evaluate(() => document.querySelector('unison-relay')?.remove())
  await expect.poll(() => connections(player), { timeout: 15_000 }).toBe(1)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  const before = await player.evaluate(() => [
    ...document.querySelectorAll('canvas:not([data-stage])'),
  ].map(c => (c as PictureCanvas).framesShown))
  await expect.poll(() => player.evaluate(() => [
    ...document.querySelectorAll('canvas:not([data-stage])'),
  ].map(c => (c as PictureCanvas).framesShown)).then(now => now.every((n, i) => n > before[i]! + 2))).toBe(true)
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

test('the layout popover swaps videos between slots and hides them in place', async ({ context, driver, extensionId }) => {
  const { anchor, follower } = await pair(context, driver, 0)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  const firstSlot = () => player.locator('[data-slot-id]').first().getAttribute('data-slot-id')
  expect(await firstSlot()).toBe(`auto:${anchor}`)

  await layoutButton(player).click()
  const list = player.locator('[data-slot="popover-content"]')
  await expect(list.locator('[data-video-target]')).toHaveCount(2)
  await expect(list.locator('[data-video-target]').first().getByLabel('Main video')).toHaveCount(1)

  const cards = list.locator('[data-video-target]')
  // The cards move while the popover zooms in.
  await list.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  await dragBy(player, cards.nth(1).getByLabel('Drag to another slot'), cards.nth(0))
  await expect.poll(firstSlot).toBe(`auto:${follower}`)
  // Only the video moved: its card is the first slot now.
  await expect(cards.nth(0)).toContainText('Fixture second')

  // A hidden video keeps its slot and is faded while the controls show.
  await list.getByRole('button', { name: 'Hide', exact: true }).first().click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)
  await expect.poll(() => tileOpacity(player, follower)).toBe('0.4')
  expect(await tileOpacity(player, anchor)).toBe('1')
  await expect(list.getByRole('button', { name: 'Add slot' })).toHaveCount(0)
  // The cards are dimmed as the pictures are.
  const dimmed = (card: Locator) => card.locator('.opacity-50')
  await expect(dimmed(cards.nth(0))).toHaveCount(1)
  await expect(dimmed(cards.nth(1))).toHaveCount(0)
  await list.getByRole('button', { name: 'Unhide', exact: true }).click()
  await expect.poll(() => tileOpacity(player, follower)).toBe('1')
  await expect(dimmed(cards.nth(0))).toHaveCount(0)

  // A video paused apart from the others is inactive: faded on the canvas, dimmed in the list.
  const status = async () => (await driver.state())?.participants.find(p => p.id === follower)?.status
  await cards.nth(0).getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(status).toBe('paused')
  await expect.poll(() => tileOpacity(player, follower)).toBe('0.4')
  await expect(dimmed(cards.nth(0))).toHaveCount(1)
  await cards.nth(0).getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(status).toBe('synced')
  await expect(dimmed(cards.nth(0))).toHaveCount(0)
  // The main video has no such button.
  await expect(cards.nth(1).getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0)

  // Moving a slot makes room for it among the others, and the unsaved layout it starts keeps the popover open.
  await list.evaluate(el => el.setAttribute('data-test-mark', ''))
  const handle = (await cards.nth(0).getByLabel('Drag to reorder the slots').boundingBox())!
  const second = (await cards.nth(1).boundingBox())!
  await player.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await player.mouse.down()
  await player.mouse.move(handle.x + handle.width / 2, second.y + second.height, { steps: 10 })
  await expect(cards.nth(1)).toHaveCSS('transform', /matrix\(1, 0, 0, 1, 0, -\d+/)
  await player.mouse.up()
  // The open popover hides the rest of the page from the accessibility tree.
  await expect(player.locator('[aria-label="Layout"]')).toContainText('Untitled')
  await expect(cards.nth(0)).toContainText('Fixture main')
  await expect(list).toHaveAttribute('data-test-mark', '')
})

test('the main video opens the videos with their offset controls', async ({ context, driver, extensionId }) => {
  await pair(context, driver, null)
  const player = await openPlayer(context, extensionId)
  const trigger = player.getByRole('button', { name: 'Videos', exact: true })
  await expect(trigger).toContainText('Fixture main')
  await expect(trigger).toContainText('+1')
  await trigger.click()
  const list = player.locator('[data-slot="popover-content"]')
  await expect(list.getByRole('heading')).toHaveCount(0)
  await expect(list.getByText('Fixture second')).toBeVisible()
  await expect(list.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(list.getByRole('button', { name: 'Hide', exact: true })).toHaveCount(0)
})

test('the pictures keep their canvases across layouts and modes', async ({ context, driver, extensionId }) => {
  const { follower } = await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.evaluate(() => document.querySelectorAll<HTMLElement>('canvas:not([data-stage])').forEach(c => (c.dataset.kept = '')))

  await drag(player, `auto:${follower}`, 120, 40)
  await expect(layoutButton(player)).toContainText('Untitled')
  await player.keyboard.press('a')
  await expect(layoutButton(player)).toContainText('Auto')
  await player.keyboard.press('e')
  await expect(player.getByRole('heading', { name: 'Layouts' })).toBeVisible()
  await player.keyboard.press('Escape')
  await expect(layoutButton(player)).toBeVisible()
  expect(await player.locator('canvas[data-kept]').count()).toBe(2)
  expect(await player.locator('canvas:not([data-stage])').count()).toBe(2)
})

/** The mean difference of two screenshots, of 255, and the largest within 8 × 8 pixels. */
function difference(page: Page, a: Buffer, b: Buffer) {
  return page.evaluate(async (images) => {
    const [x, y] = await Promise.all(images.map(async (image) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }))
    const blocks = new Map<number, number>()
    let sum = 0
    for (let i = 0; i < x!.data.length; i++) {
      const off = Math.abs(x!.data[i]! - y!.data[i]!)
      const pixel = i >> 2
      const block = (pixel % x!.width >> 3) + (Math.floor(pixel / x!.width) >> 3) * x!.width
      sum += off
      blocks.set(block, (blocks.get(block) ?? 0) + off)
    }
    return { mean: sum / x!.data.length, block: Math.max(...blocks.values()) / 256 }
  }, [
    a.toString('base64'),
    b.toString('base64'),
  ])
}

/** Have players show a layout of these slots. */
function useLayout(driver: Driver, rects: { x: number, y: number, w: number, h: number }[]) {
  return driver.page.evaluate(rects => chrome.storage.local.set({
    'unison:layouts': [
      {
        id: 'test',
        name: 'Test',
        aspect: { w: 16, h: 9 },
        slots: rects.map((rect, i) => ({ id: `s${i}`, rect })),
      },
    ],
    'unison:player': { layout: 'test', subtitles: true, mains: {} },
  }), rects)
}

/** Pictures shown by the canvas they share. */
function onStage(player: Page) {
  return player.evaluate(() => [
    ...document.querySelectorAll('canvas:not([data-stage])'),
  ].filter(c => getComputedStyle(c).visibility === 'hidden').length)
}

/** The player with each picture in its own canvas: it never hears of the shared one. */
async function openWithoutStage(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.addInitScript(() => {
    const { postMessage } = Worker.prototype
    Worker.prototype.postMessage = function (this: Worker, message: { type?: string }, ...rest: unknown[]) {
      if (message.type !== 'stage')
        (postMessage as (...args: unknown[]) => void).call(this, message, ...rest)
    } as typeof postMessage
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`chrome-extension://${extensionId}/player.html`)
  return page
}

/** The player once its two pictures are up to date and its controls gone. */
async function stillShot(player: Page) {
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.addStyleTag({ content: '.z-40 { display: none !important }' })
  await player.waitForTimeout(1000)
  return player.screenshot()
}

for (const bitmaps of [true, false]) {
  test(`several pictures share one canvas and look like in their own (${bitmaps ? 'bitmaps' : 'packed'})`, async ({ context, driver, extensionId }) => {
    const { a, follower } = await pair(context, driver, 0, ['&subs=track', ''])
    await driver.send({ type: 'seek', time: 12.5 })
    await useLayout(driver, [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.45, y: 0.55, w: 0.4, h: 0.4 },
    ])
    await expect.poll(() => video.time(a)).toBeCloseTo(12.5, 1)
    const own = await openWithoutStage(context, extensionId)
    const expected = await stillShot(own)
    expect(await onStage(own)).toBe(0)
    await own.close()

    await context.addInitScript(() => {
      const { postMessage } = Worker.prototype
      const counted = window as unknown as { arranged: number }
      counted.arranged = 0
      Worker.prototype.postMessage = function (this: Worker, message: { type?: string }, ...rest: unknown[]) {
        if (message.type === 'stage')
          counted.arranged++
        return (postMessage as (...args: unknown[]) => void).call(this, message, ...rest)
      } as typeof postMessage
    })
    const player = await openPlayer(context, extensionId, bitmaps)
    await expect.poll(() => onStage(player), { timeout: 15_000 }).toBe(2)
    const shared = await stillShot(player)
    const off = await difference(player, expected, shared)
    expect(off.mean).toBeLessThan(1)
    expect(off.block).toBeLessThan(12)

    // Arranged once: each time more changes the page between two pictures.
    await video.play(a)
    await expect.poll(() => framesShown(player)).toBeGreaterThan(5)
    const arranged = () => player.evaluate(() => (window as unknown as { arranged: number }).arranged)
    const count = await arranged()
    expect(count).toBeGreaterThan(0)
    await player.waitForTimeout(1500)
    expect(await arranged()).toBe(count)
    await video.pause(a)

    // Editing keeps them there, a single picture goes back to its own canvas.
    await player.keyboard.press('e')
    await expect(player.getByRole('heading', { name: 'Layouts' })).toBeVisible()
    await expect(player.locator('canvas[data-stage]')).toBeVisible()
    expect(await onStage(player)).toBe(2)
    await player.keyboard.press('Escape')
    await expect(player.getByRole('heading', { name: 'Layouts' })).toBeHidden()
    // On a busy machine, the canvas shows nothing for a frame where it was moved to.
    await player.waitForTimeout(500)
    // Away from the other picture, the subtitles and the controls.
    const clip = {
      x: 150,
      y: 220,
      width: 400,
      height: 170,
    }
    const before = await player.screenshot({ clip })
    await driver.send({ type: 'remove', participantId: follower })
    await expect.poll(() => onStage(player)).toBe(0)
    await expect(player.locator('canvas[data-stage]')).toBeHidden()
    // Enlarged a little differently by the browser than on the stage.
    expect((await difference(player, before, await player.screenshot({ clip }))).block).toBeLessThan(4)
  })

  test(`pictures on the shared canvas have rounded corners, none of them missing over another one (${bitmaps ? 'bitmaps' : 'packed'})`, async ({ context, driver, extensionId }) => {
    await pair(context, driver, 0)
    await useLayout(driver, [
      { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
      { x: 0.4, y: 0.4, w: 0.5, h: 0.5 },
    ])
    // Of the first picture, of the second one, and the one of the first that the second covers.
    const corners = async (player: Page) => {
      await stillShot(player)
      const shots: Buffer[] = []
      for (const [x, y] of [
        [128, 72],
        [756, 72],
        [128, 420],
        [1140, 288],
        [1140, 636],
        [756, 420],
      ] as const) {
        shots.push(await player.screenshot({
          clip: { x, y, width: 12, height: 12 },
        }))
      }
      return shots
    }
    const own = await openWithoutStage(context, extensionId)
    const expected = await corners(own)
    const player = await openPlayer(context, extensionId, bitmaps)
    await expect.poll(() => onStage(player), { timeout: 15_000 }).toBe(2)
    const shared = await corners(player)
    // The black outside of one corner makes a mean of 4.
    for (const [i, corner] of expected.entries())
      expect((await difference(player, corner, shared[i]!)).mean, `corner ${i}`).toBeLessThan(1.5)
  })
}

test('clicks play and pause, except after a resize, and a click outside a popover only closes it', async ({ context, driver, extensionId }) => {
  await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  const phase = async () => (await driver.state())?.phase

  // The space next to the videos of Auto counts as well.
  await player.mouse.click(640, 30)
  await expect.poll(phase).not.toBe('paused')
  await player.mouse.click(640, 30)
  await expect.poll(phase).toBe('paused')

  // Resizing a video that ends next to the videos is no click.
  const box = (await player.locator('[data-slot-id]').first().boundingBox())!
  await player.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await player.mouse.move(box.x + box.width - 7, box.y + box.height - 7, { steps: 5 })
  await player.mouse.down()
  await player.mouse.move(640, 30, { steps: 10 })
  await player.mouse.up()
  await expect(layoutButton(player)).toContainText('Untitled')
  await player.waitForTimeout(600)
  expect(await phase()).toBe('paused')

  await layoutButton(player).click()
  const popover = player.locator('[data-slot="popover-content"]')
  await expect(popover).toBeVisible()
  await player.mouse.click(640, 30)
  await expect(popover).toBeHidden()
  await player.waitForTimeout(600)
  expect(await phase()).toBe('paused')
})

test('right-clicking the editor canvas adds a slot there', async ({ context, driver, extensionId }) => {
  await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await expect.poll(() => pictures(player), { timeout: 15_000 }).toBe(2)
  await player.keyboard.press('e')
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)
  const canvas = (await player.locator('[data-slot-id]').first().locator('xpath=..').boundingBox())!
  const x = canvas.x + canvas.width * 0.2
  const y = canvas.y + canvas.height * 0.8
  await player.mouse.click(x, y, { button: 'right' })
  await expect(player.locator('[data-slot-id]')).toHaveCount(3)
  const added = (await player.locator('[data-slot-id]').last().boundingBox())!
  expect(Math.abs(added.x + added.width / 2 - x)).toBeLessThan(2)
  await expect(player.getByText('Empty')).toBeVisible()
})

test('the editor stops at ten slots, including right-clicks, and allows adding again after undo', async ({ context, driver, extensionId }) => {
  await pair(context, driver)
  const player = await openPlayer(context, extensionId)
  await player.keyboard.press('e')
  await expect(player.locator('[data-slot-id]')).toHaveCount(2)
  const add = player.getByRole('button', { name: 'Add slot', exact: true })
  for (let count = 3; count <= 10; count++) {
    await add.click()
    await expect(player.locator('[data-slot-id]')).toHaveCount(count)
  }
  await expect(add).toBeDisabled()

  const canvas = (await player.locator('[data-slot-id]').first().locator('xpath=..').boundingBox())!
  await player.mouse.click(canvas.x + canvas.width * 0.2, canvas.y + canvas.height * 0.8, { button: 'right' })
  await player.keyboard.press('Control+z')
  await expect(player.locator('[data-slot-id]')).toHaveCount(9)
  await expect(add).toBeEnabled()
  await player.keyboard.press('Control+Shift+z')
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  await expect(add).toBeDisabled()
})

test('only ten videos get player slots while overflow videos stay synced and can replace them', async ({ context, driver, extensionId }) => {
  const { a } = await pair(context, driver, 0)
  for (let i = 3; i <= 11; i++) {
    const id = await driver.add(await openVideo(context, `video-${i}`))
    await driver.send({ type: 'set-offset', participantId: id, offset: 0 })
  }
  const player = await openPlayer(context, extensionId)
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  expect((await driver.state())!.participants).toHaveLength(11)
  await driver.send({ type: 'seek', time: 25 })
  await expect.poll(() => video.time(a)).toBeCloseTo(25, 0)
  const overflow = context.pages().find(p => p.url().includes('name=video-11'))!
  await expect.poll(() => video.time(overflow)).toBeCloseTo(25, 0)

  await layoutButton(player).click()
  const list = player.locator('[data-slot="popover-content"]')
  const cards = list.locator('[data-video-target]')
  await expect(cards).toHaveCount(11)
  await expect(cards.last()).toContainText('Fixture video-11')
  await expect(cards.last().getByRole('button', { name: 'Add slot' })).toBeDisabled()
  await list.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  await cards.last().scrollIntoViewIfNeeded()
  await dragBy(player, cards.last().getByLabel('Drag to another slot'), cards.nth(9))
  await expect(cards.nth(9)).toContainText('Fixture video-11')
  await expect(cards.last()).toContainText('Fixture video-10')
  // A hidden video keeps its place: the overflow video gets none.
  await cards.nth(9).getByRole('button', { name: 'Hide', exact: true }).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  await expect(cards.nth(9)).toContainText('Fixture video-11')
  await expect(cards.last()).toContainText('Fixture video-10')
  await expect(cards.last().getByRole('button', { name: 'Add slot' })).toBeDisabled()
  await player.keyboard.press('Escape')
  await expect(list).toBeHidden()

  // Cloning Auto must keep all ten placed videos, the hidden one too, not give the overflow video an eleventh slot.
  const slotId = (await player.locator('[data-slot-id]').first().getAttribute('data-slot-id'))!
  // The card of the hovered video covers the middle of such a small slot.
  await drag(player, slotId, 20, 10, { x: 0.1, y: 0.9 })
  await expect(layoutButton(player)).toContainText('Untitled')
  await player.setViewportSize({ width: 1920, height: 1080 })
  await player.keyboard.press('e')
  await expect(player.getByRole('heading', { name: 'Layouts' })).toBeVisible()
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  const strip = player.locator('[data-video-target]')
  await expect(strip).toHaveCount(11)
  await expect(strip.nth(9)).toContainText('Fixture video-11')
  await expect(strip.last()).toContainText('Fixture video-10')
  await expect(strip.last().getByRole('button', { name: 'Add slot' })).toBeDisabled()
  await strip.nth(9).hover()
  await strip.nth(9).getByRole('button', { name: 'Remove slot' }).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(9)
  const freed = strip.filter({ hasText: 'Fixture video-11' })
  await expect(freed.getByRole('button', { name: 'Add slot' })).toBeEnabled()
  await freed.getByRole('button', { name: 'Add slot' }).click()
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  await expect(strip.nth(9)).toContainText('Fixture video-11')
})

test('new videos fill only the remaining player capacity and a full saved layout stays unchanged', async ({ context, driver, extensionId }) => {
  await pair(context, driver, 0)
  for (let i = 3; i <= 11; i++)
    await driver.add(await openVideo(context, `video-${i}`))
  await driver.page.evaluate(async () => {
    await chrome.storage.local.set({
      'unison:layouts': [
        {
          id: 'nine',
          name: 'Nine',
          aspect: { w: 16, h: 9 },
          slots: Array.from({ length: 9 }, (_, i) => ({
            id: `slot-${i}`,
            rect: {
              x: (i % 5) / 5,
              y: Math.floor(i / 5) / 2,
              w: 1 / 5,
              h: 1 / 2,
            },
          })),
        },
      ],
      'unison:player': { layout: 'nine', subtitles: true, mains: {} },
    })
  })
  const player = await openPlayer(context, extensionId)
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  await player.keyboard.press('Control+s')
  await expect(layoutButton(player).locator('.bg-warning')).toHaveCount(0)
  await player.reload()
  await expect(layoutButton(player)).toContainText('Nine')
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)

  await driver.add(await openVideo(context, 'video-12'))
  await expect(player.locator('[data-slot-id]')).toHaveCount(10)
  await expect(layoutButton(player).locator('.bg-warning')).toHaveCount(0)
  await layoutButton(player).click()
  const cards = player.locator('[data-slot="popover-content"] [data-video-target]')
  await expect(cards).toHaveCount(12)
  await expect(cards.nth(9)).toContainText('Fixture video-10')
  await expect(cards.nth(10)).toContainText('Fixture video-11')
  await expect(cards.last()).toContainText('Fixture video-12')
  await expect(cards.last().getByRole('button', { name: 'Add slot' })).toBeDisabled()
  expect((await driver.state())!.participants).toHaveLength(12)
})
