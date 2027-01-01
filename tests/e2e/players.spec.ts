import type { BrowserContext, Page } from '@playwright/test'
import type { Driver } from './helpers'
import { expect, expectInSync, FIXTURE, openVideo, test, video } from './helpers'

/** A main video and a synced one opened with `query`, started `offset` later. */
async function pair(context: BrowserContext, driver: Driver, query: string, offset = 0) {
  const a = await openVideo(context, 'main')
  const b = await openVideo(context, 'second', query)
  await driver.add(a)
  const follower = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: follower, offset })
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset).toBe(offset)
  return { a, b, follower }
}

const status = async (driver: Driver, id: string) => (await driver.state())?.participants.find(p => p.id === id)?.status

/** The timeline is never paused for `ms`: nothing took a player's own pauses for the user's. */
async function keepsPlaying(driver: Driver, a: Page, ms: number) {
  // States are pushed a little after changes: the last one may be from before the timeline started.
  await expect.poll(async () => (await driver.state())?.phase).toBe('playing')
  for (let t = 0; t < ms; t += 200) {
    expect((await driver.state())?.phase).not.toBe('paused')
    expect(await video.paused(a)).toBe(false)
    await new Promise(r => setTimeout(r, 200))
  }
}

test('plays and seeks a player that undoes plays while it seeks', async ({ context, driver }) => {
  const { a, b } = await pair(context, driver, '&stubborn=1', 10)
  await video.seek(a, 30)
  await expect.poll(() => video.time(b)).toBeCloseTo(20, 0)

  await video.play(a)
  await expect.poll(() => video.paused(b), { timeout: 10_000 }).toBe(false)
  await keepsPlaying(driver, a, 2000)
  await expectInSync(a, b, 10)

  // Seeking while playing: the player pauses, seeks again and plays on its own.
  await video.seek(a, 80)
  await expect.poll(() => video.time(b), { timeout: 10_000 }).toBeGreaterThan(70)
  await expect.poll(() => video.paused(b), { timeout: 10_000 }).toBe(false)
  await expect.poll(() => video.paused(a)).toBe(false)
  await keepsPlaying(driver, a, 1500)
  await expectInSync(a, b, 10)

  // Its own play state follows the others.
  await video.pause(a)
  await expect.poll(() => video.paused(b), { timeout: 10_000 }).toBe(true)
  await video.seek(a, 40)
  await expect.poll(() => video.time(b), { timeout: 10_000 }).toBeCloseTo(30, 0)
  await new Promise(r => setTimeout(r, 1500))
  expect(await video.paused(b)).toBe(true)
  expect(await video.paused(a)).toBe(true)
})

test('pauses a player that plays again at once when paused behind its back', async ({ context, driver }) => {
  const { a, b } = await pair(context, driver, '&echo=1')
  await video.play(a)
  await expectInSync(a, b, 0)
  // It pauses for seeks: a player with a will of its own.
  await video.seek(a, 30)
  await expect.poll(() => video.time(b)).toBeGreaterThan(29)
  await expect.poll(() => video.paused(b)).toBe(false)
  await expectInSync(a, b, 0)

  await video.pause(a)
  await expect.poll(() => video.paused(b)).toBe(true)
  await new Promise(r => setTimeout(r, 1500))
  expect(await video.paused(b)).toBe(true)
  expect(await video.paused(a)).toBe(true)
  expect((await driver.state())?.phase).toBe('paused')
})

test('holds the others while a video shows an ad', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&ads=1')
  await video.play(a)
  await expectInSync(a, b, 0)

  await b.evaluate(() => (window as unknown as { showAd: (s: number) => void }).showAd(4))
  await expect.poll(() => status(driver, follower)).toBe('interrupted')
  await expect.poll(() => video.paused(a)).toBe(true)

  await expect.poll(() => status(driver, follower), { timeout: 10_000 }).toBe('synced')
  await expect.poll(() => video.paused(a), { timeout: 10_000 }).toBe(false)
  await expectInSync(a, b, 0)
})

test('a video that moves on to the next episode is disconnected', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&episodes=1')
  await video.play(a)
  await expectInSync(a, b, 0)

  await b.evaluate(() => (window as unknown as { nextEpisode: () => Promise<void> }).nextEpisode())
  await expect.poll(() => status(driver, follower)).toBe('disconnected')
  await expect.poll(() => b.evaluate(() => document.querySelector('video')!.duration)).toBe(300)
  // Not taken for the same video again, while the main one plays on.
  await new Promise(r => setTimeout(r, 3000))
  expect(await status(driver, follower)).toBe('disconnected')
  expect(await video.paused(a)).toBe(false)
})

/** Where the page's own player says the content is (players stitching ads in: not the element's time). */
const content = (p: Page) => p.evaluate(() => (window as unknown as { player: { time: () => number } }).player.time())

async function expectContentInSync(p: Page, plain: Page, tolerance = 0.3) {
  await expect
    .poll(async () => Math.abs(await content(p) - await video.time(plain)), { timeout: 15_000 })
    .toBeLessThan(tolerance)
}

const PLAYERS = [
  ['a plain player', ''],
  ['a player with a play state of its own (Prime Video)', '&stubborn=1'],
  ['a player stitching its ads in, moving before its element (Paramount+, Netflix)', '&avia=1'],
  ['a player replacing the element\'s play and pause (Apple TV)', '&patched=1'],
  ['a player whose element runs ahead of the content, seeking through other positions (Hulu)', '&hulu=1'],
] as const

for (const [name, query] of PLAYERS) {
  for (const role of ['main', 'synced'] as const) {
    test(`the timeline follows the own controls of ${name}, as the ${role} video`, async ({ context, driver }) => {
      const own = await openVideo(context, role === 'main'
        ? 'main'
        : 'second', `&controls=1${query}`)
      const other = await openVideo(context, role === 'main'
        ? 'second'
        : 'main')
      const [first, second] = role === 'main'
        ? [own, other]
        : [other, own]
      await driver.add(first)
      const follower = await driver.add(second)
      await driver.send({ type: 'set-offset', participantId: follower, offset: 0 })
      await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset).toBe(0)
      // Away from the start, by the other video.
      await video.seek(other, 30)
      await expect.poll(() => content(own), { timeout: 10_000 }).toBeCloseTo(30, 0)

      // Played with its own button.
      await own.click('#own-toggle')
      await expect.poll(() => video.paused(other), { timeout: 10_000 }).toBe(false)
      await expectContentInSync(own, other)

      // Forward with its own key while playing: the others follow, and nothing takes it back.
      const before = await content(own)
      await own.keyboard.press('ArrowRight')
      // Sooner than playing there takes.
      await expect.poll(() => video.time(other), { timeout: 5000 }).toBeGreaterThan(before + 8)
      await expect.poll(() => video.paused(other), { timeout: 10_000 }).toBe(false)
      for (let t = 0; t < 2000; t += 250) {
        expect(await content(own)).toBeGreaterThan(before + 8)
        await new Promise(r => setTimeout(r, 250))
      }
      await expectContentInSync(own, other)

      // Moved by Unison while playing (its player, or another video): it lands there and plays on.
      await driver.send({ type: 'seek', time: 70 })
      await expect.poll(() => content(own), { timeout: 10_000 }).toBeGreaterThan(69.5)
      await expect.poll(() => video.paused(own), { timeout: 10_000 }).toBe(false)
      await expect.poll(() => video.paused(other), { timeout: 10_000 }).toBe(false)
      for (let t = 0; t < 2000; t += 250) {
        expect(await content(own)).toBeGreaterThan(69.5)
        await new Promise(r => setTimeout(r, 250))
      }
      await expect.poll(() => video.paused(own), { timeout: 10_000 }).toBe(false)
      await expectContentInSync(own, other)

      // Paused with its own key, then back with its own button while paused.
      await own.keyboard.press(' ')
      await expect.poll(() => video.paused(other), { timeout: 10_000 }).toBe(true)
      const pausedAt = await content(own)
      await own.click('#own-back')
      await expect.poll(() => video.time(other), { timeout: 10_000 }).toBeCloseTo(pausedAt - 10, 0)
      await new Promise(r => setTimeout(r, 1500))
      expect(await content(own)).toBeCloseTo(pausedAt - 10, 0)
      expect(await video.paused(other)).toBe(true)
      expect((await driver.state())?.phase).toBe('paused')

      // And played again.
      await own.click('#own-toggle')
      await expect.poll(() => video.paused(other), { timeout: 10_000 }).toBe(false)
      await expectContentInSync(own, other)

      // Paused from elsewhere a moment later (players undo commands at once: such pauses are taken for theirs, unless
      // pressed), it stays paused.
      await new Promise(r => setTimeout(r, 500))
      await video.pause(other)
      await expect.poll(() => own.evaluate(() => (window as unknown as { player: { paused: () => boolean } }).player.paused()), { timeout: 10_000 }).toBe(true)
      await new Promise(r => setTimeout(r, 1500))
      expect(await own.evaluate(() => document.querySelector('video')!.paused)).toBe(true)
      expect((await driver.state())?.phase).toBe('paused')
    })
  }
}

test('follows the content of a player stitching its ads in, holding the others during an ad', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&avia=1')
  // Its element plays the pre-roll first: four seconds ahead of the content.
  await video.seek(a, 50)
  await expect.poll(() => video.time(b), { timeout: 10_000 }).toBeCloseTo(54, 0)
  expect(await content(b)).toBeCloseTo(50, 0)
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.duration).toBeCloseTo(110, 0)

  // The mid-roll at 60 s holds the others for its six seconds.
  await video.play(a)
  await expect.poll(() => status(driver, follower), { timeout: 15_000 }).toBe('interrupted')
  await expect.poll(() => video.paused(a)).toBe(true)
  // Its player tells of the ad from a timer: a moment after it started.
  expect(await video.time(a)).toBeGreaterThan(59.5)
  expect(await video.time(a)).toBeLessThan(62)
  await expect.poll(() => status(driver, follower), { timeout: 15_000 }).toBe('synced')
  await expect.poll(() => video.paused(a), { timeout: 10_000 }).toBe(false)
  await expectContentInSync(b, a)
})

test('takes the length of an endless stream from the page\'s timeline', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&endless=1')
  expect(await b.evaluate(() => document.querySelector('video')!.duration)).toBe(Infinity)
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.duration).toBe(120)
  await video.seek(a, 40)
  await video.play(a)
  await expectInSync(a, b, 0)
})

test('an ad shown over a paused video interrupts nothing', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&ads=1')
  await video.play(a)
  await expectInSync(a, b, 0)
  await video.pause(a)
  await expect.poll(() => video.paused(b)).toBe(true)

  // Pause ads: shown once the user paused.
  await b.evaluate(() => (window as unknown as { showAd: (s: number) => void }).showAd(5))
  for (let t = 0; t < 2000; t += 250) {
    expect(await status(driver, follower)).toBe('synced')
    await new Promise(r => setTimeout(r, 250))
  }
  await video.play(a)
  await expect.poll(() => video.paused(b)).toBe(false)
})

test('a stream whose timeline tells percents has no length', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&endless=percent')
  await video.play(a)
  await expectInSync(a, b, 0)
  await new Promise(r => setTimeout(r, 2500))
  expect((await driver.state())?.participants.find(p => p.id === follower)?.duration).toBe(-1)
})

test('finds a player its page puts into a shadow root later', async ({ context, driver }) => {
  const a = await context.newPage()
  await a.goto(`${FIXTURE}?name=main&shadow=3000`)
  await driver.subscribe(a)
  const candidates = async () => (await driver.state())?.activeTab?.candidates.length
  await expect.poll(candidates).toBe(0)
  await a.waitForFunction(() => document.querySelector('fixture-player')!.shadowRoot)
  await expect.poll(candidates, { timeout: 4000 }).toBe(1)

  // Synced as any other.
  const anchor = await driver.add(a)
  await a.evaluate(() => (window as unknown as { player: { play: () => void } }).player.play())
  await expect.poll(async () => (await driver.state())?.phase).toBe('playing')
  expect(await status(driver, anchor)).toBe('synced')
})

test('all play on after an ad that comes up over a video just played', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&preroll=4')
  await video.play(a)
  await expect.poll(() => status(driver, follower), { timeout: 10_000 }).toBe('interrupted')
  await expect.poll(() => video.paused(a)).toBe(true)
  expect((await driver.state())?.phase).toBe('buffering')
  // The ad isn't offered as the page's video.
  await driver.subscribe(b)
  await expect.poll(async () => (await driver.state())?.activeTab?.candidates.length).toBe(1)

  await expect.poll(() => status(driver, follower), { timeout: 15_000 }).toBe('synced')
  await expect.poll(() => video.paused(a), { timeout: 10_000 }).toBe(false)
  await expectInSync(a, b, 0)
  await keepsPlaying(driver, a, 1000)
})

test('a pause during an ad stays one when the player starts its video afterwards', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&preroll=4')
  await video.play(a)
  await expect.poll(() => status(driver, follower), { timeout: 10_000 }).toBe('interrupted')
  await driver.send({ type: 'pause' })
  await expect.poll(async () => (await driver.state())?.phase).toBe('paused')

  await expect.poll(() => b.evaluate(() => !document.getElementById('overlay')), { timeout: 10_000 }).toBe(true)
  await new Promise(r => setTimeout(r, 1500))
  expect((await driver.state())?.phase).toBe('paused')
  expect(await video.paused(a)).toBe(true)
  expect(await video.paused(b)).toBe(true)
})

test('a main video added during its ad starts the timeline once it plays', async ({ context, driver }) => {
  const a = await openVideo(context, 'main', '&preroll=5')
  await video.play(a)
  await a.waitForSelector('#overlay')
  await new Promise(r => setTimeout(r, 500))
  const anchor = await driver.add(a)
  await expect.poll(() => status(driver, anchor)).toBe('interrupted')
  // The one offered was the page's video, not its ad.
  expect((await driver.state())?.participants[0].duration).toBe(120)

  await expect.poll(async () => (await driver.state())?.phase, { timeout: 15_000 }).toBe('playing')
  await expect.poll(() => status(driver, anchor)).toBe('synced')
  await keepsPlaying(driver, a, 1000)
})

test('a page that starts its video on its own after an ad starts the timeline, unless another video is paused', async ({ context, driver }) => {
  const showPreroll = (page: Page) => page.evaluate(() => void (window as unknown as { showPreroll: () => void }).showPreroll())
  // Paused videos are asked how they are only every few seconds: the ads last longer.
  const a = await openVideo(context, 'main', '&preroll=6')
  const anchor = await driver.add(a)
  await showPreroll(a)
  await expect.poll(() => status(driver, anchor), { timeout: 10_000 }).toBe('interrupted')
  await expect.poll(() => video.paused(a), { timeout: 15_000 }).toBe(false)
  await keepsPlaying(driver, a, 1000)

  await driver.send({ type: 'pause' })
  const b = await openVideo(context, 'second', '&preroll=6')
  const follower = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: follower, offset: 0 })
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset).toBe(0)
  await showPreroll(b)
  await expect.poll(() => status(driver, follower), { timeout: 10_000 }).toBe('interrupted')
  await expect.poll(() => status(driver, follower), { timeout: 15_000 }).toBe('synced')
  await new Promise(r => setTimeout(r, 1500))
  expect((await driver.state())?.phase).toBe('paused')
  expect(await video.paused(b)).toBe(true)
})

test('a video stays synced while its page completes its address, and is found there after a reload', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&rewrite=load')
  await video.play(a)
  await expect.poll(() => b.evaluate(() => location.search)).toContain('file=clock.webm')
  for (let t = 0; t < 4500; t += 250) {
    expect(await status(driver, follower)).not.toBe('disconnected')
    await new Promise(r => setTimeout(r, 250))
  }
  await expectInSync(a, b, 0)

  await b.reload()
  await expect.poll(() => status(driver, follower), { timeout: 15_000 }).toBe('synced')
  await expectInSync(a, b, 0)
})

test('a video whose page goes on to one as long as it at another address is disconnected', async ({ context, driver }) => {
  const { a, b, follower } = await pair(context, driver, '&episodes=1')
  await video.play(a)
  await expectInSync(a, b, 0)
  await b.evaluate(async () => {
    history.pushState(null, '', '?name=next')
    await new Promise(r => setTimeout(r, 500))
    await (window as unknown as { nextEpisode: (duration: number) => Promise<void> }).nextEpisode(120)
  })
  await expect.poll(() => status(driver, follower)).toBe('disconnected')
  await new Promise(r => setTimeout(r, 3000))
  expect(await status(driver, follower)).toBe('disconnected')
})

test('of several videos as long as each other, the same one is found after a reload', async ({ context, driver }) => {
  const a = await openVideo(context, 'main', '&twin=1')
  await driver.subscribe(a)
  await expect.poll(async () => (await driver.state())?.activeTab?.candidates.length).toBe(2)
  const twin = (await driver.state())!.activeTab!.candidates.find(c => c.width === 480)!
  await driver.send({
    type: 'add',
    tabId: twin.tabId,
    frameId: twin.frameId,
    candidateId: twin.candidateId,
  })
  await expect.poll(async () => (await driver.state())?.participants.length).toBe(1)
  await driver.send({ type: 'seek', time: 42 })
  const times = () => a.evaluate(() => Array.from(document.querySelectorAll('video')).map(v => Math.round(v.currentTime)))
  await expect.poll(times).toEqual([0, 42])

  await a.reload()
  await expect.poll(times, { timeout: 15_000 }).toEqual([0, 42])
})

test('a page that pauses its video when its tab is left doesn\'t stop the others, nor start them when shown', async ({ context, driver }) => {
  const { a, b } = await pair(context, driver, '&hides=1')
  const switchTab = (hidden: boolean) => b.evaluate(hidden => (window as unknown as { switchTab: (hidden: boolean) => void }).switchTab(hidden), hidden)
  await video.play(a)
  await expectInSync(a, b, 0)
  await switchTab(true)
  await expect.poll(() => video.paused(b)).toBe(false)
  await keepsPlaying(driver, a, 1500)
  await expectInSync(a, b, 0)

  await driver.send({ type: 'pause' })
  await expect.poll(() => video.paused(b)).toBe(true)
  // The pause is Unison's, and over.
  await new Promise(r => setTimeout(r, 1500))
  await switchTab(false)
  await new Promise(r => setTimeout(r, 1000))
  expect((await driver.state())?.phase).toBe('paused')
  expect(await video.paused(a)).toBe(true)
  await expect.poll(() => video.paused(b)).toBe(true)
})

test('a video added before it has loaded goes where the others are, not where its player puts it', async ({ context, driver }) => {
  const a = await openVideo(context, 'main')
  await driver.add(a)
  await video.seek(a, 20)
  const b = await context.newPage()
  await b.goto(`${FIXTURE}?name=second&remembers=45`)
  const load = () => b.evaluate(() => (window as unknown as { loadVideo: () => void }).loadVideo())
  const follower = await driver.add(b)
  await driver.send({ type: 'set-offset', participantId: follower, offset: 0 })
  await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset).toBe(0)
  await load()
  await expect.poll(() => video.time(b)).toBeCloseTo(45, 0)
  await expect.poll(() => video.time(b), { timeout: 10_000 }).toBeCloseTo(20, 0)
  await expect.poll(() => video.paused(b)).toBe(true)
  expect((await driver.state())?.phase).toBe('paused')
  expect(await video.time(a)).toBeCloseTo(20, 0)
  // What is done in its page afterwards counts as ever.
  await new Promise(r => setTimeout(r, 1000))
  await video.seek(b, 70)
  await expect.poll(() => video.time(a)).toBeCloseTo(70, 0)
  await video.play(b)
  await expect.poll(() => video.paused(a)).toBe(false)
  await expectInSync(a, b, 0)
})

for (const [what, query] of [
  ['puts its video where it was left', '&restores=45'],
  ['does so telling of no seek', '&restores=45&silent=1'],
  ['plays its video', '&restores=20'],
  ['puts its video elsewhere just as it is found again', '&meets=45'],
]) {
  test(`a reloaded page that ${what} doesn't move a paused session`, async ({ context, driver }) => {
    const { a, b } = await pair(context, driver, query)
    await video.seek(a, 20)
    await expect.poll(() => video.time(b)).toBeCloseTo(20, 0)
    // Nothing may be evaluated in the page from here on: that counts as the user's gesture.
    await b.reload()
    await expect.poll(async () => (await driver.state())?.participants.every(p => p.status === 'synced')).toBe(true)
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 200))
      expect((await driver.state())?.phase).toBe('paused')
      expect(await video.time(a)).toBeCloseTo(20, 0)
    }
    // Exactly where the others are, not where its page had played it to until then.
    expect(await video.time(b)).toBeCloseTo(20, 1)
    expect(await video.paused(b)).toBe(true)
  })
}

test('a reloaded page that plays its video as its time to start up runs out doesn\'t leave it elsewhere', async ({ context, driver }) => {
  const { a, b } = await pair(context, driver, '&replays=9.7')
  await video.seek(a, 20)
  await expect.poll(() => video.time(b)).toBeCloseTo(20, 0)
  const loaded = b.waitForEvent('load')
  await b.reload()
  await loaded
  // Nothing may be evaluated in the page until then: that counts as the user's gesture.
  await new Promise(r => setTimeout(r, 12_500))
  expect(await video.time(b)).toBeCloseTo(20, 1)
  expect(await video.paused(b)).toBe(true)
  expect((await driver.state())?.phase).toBe('paused')
  expect(await video.time(a)).toBeCloseTo(20, 1)
})

for (const role of ['main', 'synced'] as const) {
  // Where it was left the last time, or the start.
  for (const [place, how, query] of [
    [70, '', '&restores=70'],
    [0, '', '&restores=0'],
    [70, ', telling of no seek', '&restores=70&silent=1'],
    [70, ', just as it is found again', '&meets=70'],
  ] as const) {
    test(`a reloaded page that puts its video at ${place} s while all play doesn't take the others along, as the ${role} video${how}`, async ({ context, driver }) => {
      const a = await openVideo(context, 'main', role === 'main'
        ? query
        : '')
      const b = await openVideo(context, 'second', role === 'main'
        ? ''
        : query)
      await driver.add(a)
      const follower = await driver.add(b)
      await driver.send({ type: 'set-offset', participantId: follower, offset: 0 })
      await expect.poll(async () => (await driver.state())?.participants.find(p => p.id === follower)?.offset).toBe(0)
      await driver.send({ type: 'seek', time: 20 })
      await driver.send({ type: 'play' })
      await expectInSync(a, b, 0)
      const [reloaded, other] = role === 'main'
        ? [a, b]
        : [b, a]
      // Nothing may be evaluated in the page from here on: that counts as the user's gesture.
      await reloaded.reload()
      // It goes elsewhere twice, 1.5 s after it has loaded the last time.
      for (let i = 0; i < 25; i++) {
        await new Promise(r => setTimeout(r, 200))
        const time = await video.time(other)
        expect(time).toBeGreaterThan(19)
        expect(time).toBeLessThan(40)
      }
      await expect.poll(async () => (await driver.state())?.participants.every(p => p.status === 'synced')).toBe(true)
      await expectInSync(a, b, 0)
      expect((await driver.state())?.phase).toBe('playing')
    })
  }
}
