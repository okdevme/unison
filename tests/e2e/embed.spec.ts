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

interface DomNode {
  nodeId: number
  attributes?: string[]
  children?: DomNode[]
  shadowRoots?: DomNode[]
}

/** Elements of the page, closed shadow roots included, that have `attribute` (and `value`, if given), in order. */
async function pierced(page: Page, attribute: string, value?: string) {
  const cdp = await page.context().newCDPSession(page)
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }) as { root: DomNode }
  const found: DomNode[] = []
  const walk = (node: DomNode) => {
    const attrs = node.attributes ?? []
    for (let i = 0; i < attrs.length; i += 2) {
      if (attrs[i] === attribute && (value === undefined || attrs[i + 1] === value))
        found.push(node)
    }
    for (const child of [
      ...(node.shadowRoots ?? []),
      ...(node.children ?? []),
    ])
      walk(child)
  }
  walk(root)
  const center = async (node: DomNode) => {
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId }) as { model: { border: number[] } }
    const [x1, y1, , , x3, y3] = model.border
    return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 }
  }
  const style = async (node: DomNode, name: string) => {
    const { computedStyle } = await cdp.send('CSS.getComputedStyleForNode', { nodeId: node.nodeId }) as {
      computedStyle: { name: string, value: string }[]
    }
    return computedStyle.find(p => p.name === name)?.value
  }
  await cdp.send('CSS.enable')
  return {
    nodes: found,
    center,
    style,
    detach: () => cdp.detach(),
  }
}

test('a protected video is marked, and the player opens in its page unless asked for a separate tab', async ({ context, driver, extensionId }) => {
  const { a, anchor } = await pair(context, driver, ['main'])
  const panel = await sidePanel(context, extensionId)
  await expect(panel.getByLabel('Protected video', { exact: true })).toBeVisible()

  await openButton(panel).click()
  await expect.poll(() => embedded(a)).toBe(1)
  await expect.poll(async () => (await driver.state())?.player?.participantId).toBe(anchor)
  // Green while the player is open in its page.
  await expect(panel.getByLabel('Protected video', { exact: true })).toHaveClass(/fill-green-500/)
  await expect.poll(async () => (await accessibleNames(a)).includes('Unison Player')).toBe(true)
  // The video is out of its page's sight in there, and connected all the same.
  for (let i = 0; i < 15; i++) {
    expect((await driver.state())!.participants[0].status).toBe('synced')
    await a.waitForTimeout(200)
  }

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
  await expect(panel.getByLabel('Protected video', { exact: true })).toHaveClass(/fill-red-500/)

  // An open player is brought to the front, not opened again.
  await panel.bringToFront()
  await openButton(panel).click()
  await panel.waitForTimeout(500)
  expect(playerTabs(context)).toHaveLength(1)
  expect(await embedded(a)).toBe(0)
})

test('a protected video is left out of Auto in a separate player tab once the controls hide', async ({ context, driver, extensionId }) => {
  const { anchor, follower } = await pair(context, driver, ['second'])
  // Synced from the start: only its picture keeps it from taking part in the player.
  await driver.send({ type: 'set-offset', participantId: follower, offset: 0 })
  const player = await context.newPage()
  await player.setViewportSize({ width: 1280, height: 720 })
  await player.goto(`chrome-extension://${extensionId}/player.html`)
  const second = player.locator(`[data-slot-id="auto:${follower}"]`)
  await expect(second).toHaveCount(1)
  await expect(player.getByText('This video is protected')).toBeVisible({ timeout: 15_000 })
  await player.keyboard.press('k')
  await expect.poll(async () => (await driver.state())?.phase).toBe('playing')
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.status).toBe('synced')

  // Its picture can't be shown here: the main video takes its place.
  await player.mouse.move(640, 5)
  const main = player.locator(`[data-slot-id="auto:${anchor}"]`)
  const shared = (await main.boundingBox())!.width
  await expect(second).toHaveCount(0, { timeout: 5000 })
  await expect.poll(async () => (await main.boundingBox())!.width).toBeGreaterThan(shared + 100)

  await player.mouse.move(640, 15)
  await expect(second).toHaveCount(1)
})

test('the tab of a page with the player open is titled and iconed as the player\'s, and gets its own back', async ({ context, driver }) => {
  const { a, anchor } = await pair(context, driver, ['main'])
  const icons = () => a.evaluate(() => Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i]'),
    link => link.id || link.href.slice(0, 'data:image/svg+xml'.length),
  ))
  expect(await icons()).toEqual(['fixture-icon'])

  await driver.send({ type: 'open-player', participantId: anchor })
  await expect.poll(() => embedded(a)).toBe(1)
  await expect.poll(() => a.title()).toBe('Unison Player in Fixture main')
  await expect.poll(icons).toEqual(['data:image/svg+xml'])
  // Unison's icon with the page's in it.
  const icon = await a.evaluate(() => decodeURIComponent(document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href))
  expect(icon).toContain('%2322c55e')
  // The page renames itself and adds an icon: the title follows, the icon stays Unison's.
  await a.evaluate(() => {
    document.title = 'Renamed'
    const link = document.createElement('link')
    link.rel = 'icon'
    link.id = 'late-icon'
    document.head.append(link)
  })
  await expect.poll(() => a.title()).toBe('Unison Player in Renamed')
  await expect.poll(icons).toEqual(['data:image/svg+xml'])
  // Cards show the page's title.
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === anchor)?.title).toBe('Renamed')

  // The player moves to a tab of its own.
  await driver.send({ type: 'open-player' })
  await expect.poll(() => embedded(a)).toBe(0)
  await expect.poll(() => a.title()).toBe('Renamed')
  expect(await icons()).toEqual(['fixture-icon', 'late-icon'])
})

test('with several protected videos, the page to open the player in is asked first', async ({ context, driver, extensionId }) => {
  const { a, b, follower } = await pair(context, driver, ['main', 'second'])
  const panel = await sidePanel(context, extensionId)

  await openButton(panel, 'Open Unison Player in…').click()
  const dialog = panel.getByRole('dialog')
  await expect(dialog).toContainText('Protected videos can only be watched in their tab')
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

test('only protected videos that are connected are offered as the player\'s page', async ({ context, driver, extensionId }) => {
  const { a, b, anchor, follower } = await pair(context, driver, ['main', 'second'])
  const status = async (id: string) => (await driver.state())?.participants.find(p => p.id === id)?.status
  const panel = await sidePanel(context, extensionId)

  // One of them gone: the player opens in the page of the other, without asking.
  await b.goto('about:blank')
  await expect.poll(() => status(follower)).toBe('disconnected')
  await panel.bringToFront()
  await openButton(panel).click()
  await expect.poll(() => embedded(a)).toBe(1)
  await expect.poll(async () => (await driver.state())?.player?.participantId).toBe(anchor)

  // Both gone: it opens in a tab of its own.
  await a.goto('about:blank')
  await expect.poll(() => status(anchor)).toBe('disconnected')
  await expect.poll(async () => (await driver.state())?.player ?? null).toBeNull()
  await panel.bringToFront()
  await expect(panel.getByRole('button', { name: 'More ways to open' })).toBeHidden()
  const opened = context.waitForEvent('page')
  await openButton(panel).click()
  await expect(await opened).toHaveURL(/player\.html$/)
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

test('videos are swapped between slots in the player of a page, whose cards show the ring of their handle', async ({ context, driver }) => {
  const { a, anchor, follower } = await pair(context, driver, ['main'])
  await a.setViewportSize({ width: 1280, height: 720 })
  await driver.send({ type: 'open-player', participantId: anchor })
  await expect.poll(() => embedded(a)).toBe(1)
  await a.bringToFront()
  const layout = await pierced(a, 'aria-label', 'Layout')
  const button = await layout.center(layout.nodes[0])
  await layout.detach()
  await a.mouse.click(button.x, button.y)
  await expect.poll(async () => (await accessibleNames(a)).filter(n => n === 'Drag to another slot').length).toBe(2)
  // The popover zooms in.
  await a.waitForTimeout(500)

  const grips = await pierced(a, 'aria-label', 'Drag to another slot')
  const from = await grips.center(grips.nodes[1])
  await a.mouse.move(from.x, from.y)
  // The card of the hovered handle is ringed (box-shadow), unlike its slot.
  const cards = await pierced(a, 'class')
  const rings = []
  for (const node of cards.nodes.filter(n => n.attributes!.some(v => v.includes('has-[.video-grip:hover]:ring-1'))))
    rings.push(await cards.style(node, 'box-shadow'))
  expect(rings).toHaveLength(2)
  expect(rings[1]).not.toBe('none')
  expect(rings[0]).toBe('none')
  await cards.detach()

  const targets = await pierced(a, 'data-video-target')
  const to = await targets.center(targets.nodes[0])
  await targets.detach()
  await grips.detach()
  await a.mouse.down()
  await a.mouse.move(to.x, to.y, { steps: 10 })
  await a.mouse.up()
  // The second video has the first slot now.
  await expect.poll(async () => {
    const slots = await pierced(a, 'data-slot-id')
    await slots.detach()
    const attrs = slots.nodes[0]?.attributes ?? []
    return attrs[attrs.indexOf('data-slot-id') + 1]
  }).toBe(`auto:${follower}`)
})

test('the player opens in a page showing its video in a modal dialog, and takes clicks there', async ({ context, driver }) => {
  const a = await openVideo(context, 'main', '&drm=1&modal=1')
  const b = await openVideo(context, 'second')
  const anchor = await driver.add(a)
  await driver.add(b)
  await expect.poll(async () => (await driver.state())?.participants.filter(p => p.protected).length).toBe(1)
  await driver.send({ type: 'open-player', participantId: anchor })
  await expect.poll(() => embedded(a)).toBe(1)
  // The rest of the page is inert while the dialog is shown: the player is in the dialog.
  expect(await a.evaluate(() => document.querySelector('unison-player')!.parentElement!.localName)).toBe('dialog')
  await a.bringToFront()
  await expect.poll(async () => (await accessibleNames(a)).includes('Play')).toBe(true)
  // The control bar's: the first one laid out.
  const play = await pierced(a, 'aria-label', 'Play')
  let button: { x: number, y: number } | null = null
  for (const node of play.nodes) {
    button = await play.center(node).catch(() => null)
    if (button)
      break
  }
  await play.detach()
  if (!button)
    throw new Error('No Play button laid out')
  await a.mouse.click(button.x, button.y)
  await expect.poll(async () => (await driver.state())?.phase).toBe('playing')
  // The video is in the player's closed shadow root now.
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === anchor)?.playing).toBe(true)
})

test('the page player paints the mirrored video beside a protected video', async ({ context, driver }) => {
  const { a, b, anchor, follower } = await pair(context, driver, ['main'])
  await driver.send({ type: 'set-offset', participantId: follower, offset: 0 })
  await driver.send({ type: 'open-player', participantId: anchor })
  await expect.poll(() => embedded(a)).toBe(1)
  await driver.send({ type: 'play' })
  await expect.poll(async () => {
    const picture = a.frames().find(frame => frame.url().includes('/frames.html#'))
    return picture?.evaluate(() => (document.querySelector('canvas') as HTMLCanvasElement & { framesShown?: number }).framesShown ?? 0)
  }).toBeGreaterThan(5)

  // Losing the relay should switch to the page player's WebRTC canvas.
  await b.evaluate(() => document.querySelector('unison-relay')?.remove())
  // The clock fixture has a dark blue background (#1e1b4b). Check a pixel away from the timestamp.
  const cdp = await context.newCDPSession(a)
  try {
    await cdp.send('DOM.enable')
    await expect.poll(async () => {
      const { nodes } = await cdp.send('DOM.getFlattenedDocument', { depth: -1, pierce: true })
      const canvas = nodes.find(n => n.nodeName === 'CANVAS')
      if (!canvas)
        return 0
      const { object } = await cdp.send('DOM.resolveNode', { nodeId: canvas.nodeId })
      const { result } = await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: `function() {
          if (!this.width) return 0
          const ctx = document.createElement('canvas').getContext('2d')
          ctx.drawImage(this, 0, 0)
          return ctx.getImageData(5, 5, 1, 1).data[2]
        }`,
      })
      return result.value
    }).toBeGreaterThan(40)
  }
  finally {
    await cdp.detach()
  }
})
