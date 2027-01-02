import type { Page } from '@playwright/test'
import { expect, expectInSync, FIXTURE, openVideo, test, video } from './helpers'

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

test('small offset edits carry a playing follower there by its rate, without seeking', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second')
  await driver.add(a)
  const followerId = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: followerId, offset: 10 })
  await video.seek(a, 30)
  await expect.poll(() => video.time(b)).toBeCloseTo(20, 0)
  await video.play(a)
  // Under way: the follower plays once the background learns of the play.
  await expect.poll(() => video.time(b)).toBeGreaterThan(21)
  await expectInSync(a, b, 10, 0.05)
  interface Watch { rates: number[], seeks: number }
  await b.evaluate(() => {
    const v = document.querySelector('video')!
    const w = { rates: [] as number[], seeks: 0 }
    ;(window as unknown as { watch: Watch }).watch = w
    v.addEventListener('ratechange', () => w.rates.push(v.playbackRate))
    v.addEventListener('seeking', () => w.seeks++)
  })

  // Small steps, one right after the other: 0.2 s at 25 % slower take 0.8 s.
  await driver.send({ type: 'nudge', participantId: followerId, delta: 0.1 })
  await driver.send({ type: 'nudge', participantId: followerId, delta: 0.1 })
  await expect
    .poll(async () => {
      const [ta, tb] = await Promise.all([
        video.time(a),
        video.time(b),
      ])
      return Math.abs(ta - 10.2 - tb)
    }, { timeout: 2000 })
    .toBeLessThan(0.05)
  await expect.poll(() => b.evaluate(() => document.querySelector('video')!.playbackRate), { timeout: 5000 }).toBe(1)
  const { rates, seeks } = await b.evaluate(() => (window as unknown as { watch: Watch }).watch)
  expect(seeks).toBe(0)
  expect(rates).toContain(0.75)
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
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === followerId)?.offset).toBe(5)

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

for (const [kind, query] of [
  ['element', ''],
  ['Prime-like player', '&stubborn=1'],
]) {
  test(`holds a video that ends before the others short of its end (${kind})`, async ({ context, driver }) => {
    const a = await openVideo(context, 'main', query)
    const b = await openVideo(context, 'second')
    await a.evaluate(() => {
      const w = window as unknown as { ended?: boolean }
      w.ended = false
      document.querySelector('video')!.addEventListener('ended', () => (w.ended = true))
    })
    const anchorId = await driver.add(a)
    const followerId = await driver.add(b)
    // The main video ends at 120 s on the timeline, the synced one at 130 s.
    await driver.send({ type: 'set-offset', participantId: followerId, offset: 10 })
    await video.seek(a, 116)
    await expect.poll(() => video.time(b)).toBeCloseTo(106, 0)
    // The Prime-like player pauses for its seek a while.
    await a.waitForFunction(() => !document.querySelector('video')!.seeking && document.querySelector('video')!.readyState >= 3)
    await new Promise(r => setTimeout(r, 1000))
    await video.play(a)
    await expect.poll(() => video.paused(b)).toBe(false)

    const status = async (id: string) => (await driver.state())?.participants.find(p => p.id === id)?.status
    await expect.poll(() => status(anchorId), { timeout: 10_000 }).toBe('finished')
    await expect.poll(() => video.paused(a)).toBe(true)
    await new Promise(r => setTimeout(r, 1500))
    expect(await video.paused(a)).toBe(true)
    expect(await a.evaluate(() => (window as unknown as { ended: boolean }).ended)).toBe(false)
    expect(await video.time(a)).toBeGreaterThan(119)
    expect(await video.time(a)).toBeLessThan(120)
    expect(await status(anchorId)).toBe('finished')
    expect(await video.paused(b)).toBe(false)
    expect((await driver.state())?.phase).toBe('playing')

    // Back into its range: it plays again.
    await video.seek(b, 80)
    await expect.poll(() => video.paused(a)).toBe(false)
    await expectInSync(a, b, 10)
  })
}

for (const [kind, startup] of [
  ['preload="auto"', '1'],
  ['preload left to the browser', 'default'],
]) {
  test(`restores a streaming video only after its first frame loads (${kind})`, async ({ context, driver }) => {
    const page = await openVideo(context, 'startup', `&startup=${startup}`)
    await driver.add(page)
    await video.seek(page, 42)
    await expect.poll(async () => (await driver.state())?.participants[0]?.time).toBeCloseTo(42, 0)
    await page.evaluate(() => sessionStorage.setItem('delayFrames', '1'))
    await page.reload()
    await page.waitForFunction(() => document.querySelector('video')!.readyState === 1 && 'loadFrames' in window)
    const candidate = async () => (await driver.state())?.activeTab?.candidates[0]
    await expect.poll(async () => (await candidate())?.readyState).toBe(1)
    // Wait for another scan with only metadata, giving the hub a full chance to reconnect.
    await page.evaluate(() => {
      document.querySelector('video')!.width = 616
    })
    await expect.poll(async () => (await candidate())?.width).toBe(616)
    expect(await video.time(page)).toBe(0)
    await page.evaluate(() => (window as unknown as { loadFrames: () => void }).loadFrames())
    await expect.poll(() => video.time(page)).toBeCloseTo(42, 0)
    await expect.poll(() => video.paused(page)).toBe(true)
  })
}

test('the end of a video that loops in its page is the end', async ({ context, driver }) => {
  const a = await openVideo(context, 'main', '&loop=1')
  const id = await driver.add(a)
  await driver.send({ type: 'seek', time: 118 })
  await expect.poll(() => video.time(a)).toBeCloseTo(118, 0)
  await driver.send({ type: 'play' })
  await expect.poll(async () => (await driver.state())?.finished, { timeout: 10_000 }).toBe(true)
  await new Promise(r => setTimeout(r, 1000))
  expect(await video.time(a)).toBeGreaterThan(119)
  expect(await video.paused(a)).toBe(true)
  // The page has it back once it is let go of.
  await driver.send({ type: 'remove', participantId: id })
  await expect.poll(() => a.evaluate(() => document.querySelector('video')!.loop)).toBe(true)
})
