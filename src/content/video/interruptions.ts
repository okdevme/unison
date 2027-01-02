import type { Media } from './media'
import { isAdLabel, isAdText, namesAd } from '@/core/page/ad-labels'
import { AD_MAX_DURATION } from '@/core/sync/candidates'

const AD_NAMED = '[class*="ad" i], [id*="ad" i], [data-uia*="ad" i], [data-testid*="ad" i], [data-test-id*="ad" i]'
/** How far up from the video the player's own element is looked for. */
const MAX_DEPTH = 8
const CHECK_MS = 300
/** An ad in an element of its own is shown over at least this much of the content's picture. */
const AD_COVER = 0.6

/**
 * Seen on the page: laid out, not hidden, and neither it nor an element around it transparent. Players keep their ad
 * badge after the ad, fading out its container only (Paramount+).
 */
function rendered(el: Element): boolean {
  if (!el.getClientRects().length)
    return false
  if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    return false
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (Number(getComputedStyle(e).opacity) <= 0.05)
      return false
  }
  return true
}

function namedAd(el: Element): boolean {
  const names = [
    el.getAttribute('class'),
    el.id,
    el.getAttribute('data-uia'),
    el.getAttribute('data-testid'),
    el.getAttribute('data-test-id'),
  ]
  return names.some(name => !!name && namesAd(name))
}

/** The player's element around the video: the largest ancestor not much larger than the video. */
export function playerRoot(start: Element): Element {
  const rect = start.getBoundingClientRect()
  const area = Math.max(1, rect.width * rect.height)
  let root: Element = start.parentElement ?? start
  let el = start.parentElement
  for (let depth = 0; el && el !== document.body && depth < MAX_DEPTH; depth++, el = el.parentElement) {
    const r = el.getBoundingClientRect()
    if (r.width * r.height > area * 2.5)
      break
    root = el
  }
  return root
}

const isPlaying = (video: HTMLVideoElement) => !video.paused && !video.ended

/** How much of `box` is under `el`, 0..1; all of it where the box has no size (the video is shown elsewhere). */
function cover(el: Element, box: DOMRect): number {
  const area = box.width * box.height
  if (!area)
    return 1
  const r = el.getBoundingClientRect()
  const w = Math.min(r.right, box.right) - Math.max(r.left, box.left)
  const h = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top)
  return w > 0 && h > 0
    ? (w * h) / area
    : 0
}

/** Where the player shows its picture: the video, or the whole player while that is hidden or shown elsewhere. */
function pictureBox(root: Element, video: HTMLVideoElement | null): DOMRect {
  const box = video && root.contains(video)
    ? video.getBoundingClientRect()
    : null
  return box && box.width * box.height > 0
    ? box
    : root.getBoundingClientRect()
}

/**
 * A visible ad label or countdown over the player's picture: an element named like an ad part, or a label reading "Ad".
 * Elements around the video are no ad parts, whatever the player's state is called, nor are labels beside it.
 */
export function showsAd(root: Element, video: HTMLVideoElement | null = null): boolean {
  const box = pictureBox(root, video)
  for (const el of root.querySelectorAll<HTMLElement>(AD_NAMED)) {
    if (el instanceof HTMLVideoElement || !namedAd(el) || (video && el.contains(video)))
      continue
    // eslint-disable-next-line unicorn/prefer-dom-node-text-content -- the rendered text: hidden parts left out
    if (rendered(el) && cover(el, box) && isAdText(el.innerText))
      return true
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!isAdLabel(node.nodeValue ?? ''))
      continue
    const parent = node.parentElement
    if (parent && rendered(parent) && cover(parent, box))
      return true
  }
  return false
}

/** Ads seen playing: they stay ads while paused (a click on most pauses them). */
const ads = new WeakSet<HTMLVideoElement>()

/**
 * The ad played in an element of its own over `video`, whose content waits meanwhile (Google's IMA SDK, whose labels are
 * in a frame of another site): a short video over most of the picture, shorter than the content.
 */
export function adOver(video: HTMLVideoElement, root: Element): HTMLVideoElement | null {
  if (video.ended || (!video.paused && video.readyState >= 3))
    return null
  const others = Array.from(root.querySelectorAll('video')).filter(v => v !== video)
  if (!others.length)
    return null
  const box = pictureBox(root, video)
  return others.find((v) => {
    if (v.ended || v.readyState < 1 || !(v.duration <= AD_MAX_DURATION) || (v.paused && !ads.has(v)))
      return false
    // A video that hasn't loaded yet may be as short: then only what is named an ad.
    const shorter = video.duration > 0
      ? v.duration < video.duration - 3
      : inAdPart(v, root)
    if (!shorter || cover(v, box) < AD_COVER || !rendered(v))
      return false
    ads.add(v)
    return true
  }) ?? null
}

function inAdPart(video: HTMLVideoElement, root: Element): boolean {
  for (let el: Element | null = video; el && el !== root; el = el.parentElement) {
    if (namedAd(el))
      return true
  }
  return false
}

/**
 * Detects playback of something other than the bound content (ads, pre-rolls):
 * - the page's player says so (adapters, YouTube's player),
 * - the player around the video shows an ad's label or countdown,
 * - another video plays over the waiting one,
 * - the element suddenly reports a clearly shorter duration (an ad loaded into the same element). Longer durations are
 *   not suspicious: some players grow the duration while streaming.
 */
export class Interruptions {
  /** Found while the video is in its page, and kept while it is shown elsewhere (page player). */
  private root: Element | null = null
  private checked = { at: 0, ad: false }

  constructor(private readonly media: Media) {}

  /** Ad shown by the player, regardless of the duration. */
  get ad(): boolean {
    const now = Date.now()
    if (now - this.checked.at < CHECK_MS)
      return this.checked.ad
    this.checked = {
      at: now,
      ad: this.detectAd(),
    }
    return this.checked.ad
  }

  /** Something plays in the player: during an interruption, the ad. */
  get playing(): boolean {
    return isPlaying(this.media.video) || this.videos().some(isPlaying)
  }

  interrupted(expectedDuration: number): boolean {
    if (this.ad)
      return true
    // A page's player that tells the content tells its ads too; its element's duration may not be the content's.
    if (this.media.tellsContent)
      return false
    const duration = this.media.duration
    if (expectedDuration > 0 && Number.isFinite(duration) && duration > 0)
      return expectedDuration - duration > Math.max(3, expectedDuration * 0.02)
    return false
  }

  private detectAd(): boolean {
    const video = this.media.video
    if (this.media.ad || siteSaysAd(video))
      return true
    // A page's player that tells the content tells its ads: the page's labels may be others' (Paramount+ keeps its
    // pause ad's "Advertisement" up while the video plays in the Unison Player).
    if (this.media.tellsContent)
      return false
    if (!this.root?.isConnected && video.isConnected && !inUnisonPlayer(video))
      this.root = playerRoot(video)
    if (!this.root?.isConnected)
      return false
    if (adOver(video, this.root))
      return true
    // Players show ads over a paused video too (pause ads): no interruption of anything playing. Ads in an element of
    // their own play while the content's is paused.
    if (!isPlaying(video) && !video.seeking && !this.videos().some(isPlaying))
      return false
    return showsAd(this.root, video)
  }

  /** All videos of the player, as long as it is in the page. */
  private videos(): HTMLVideoElement[] {
    return this.root?.isConnected
      ? Array.from(this.root.querySelectorAll('video'))
      : []
  }
}

/** Shown by the page player (`src/page-player`), away from its page. */
export function inUnisonPlayer(node: Node): boolean {
  const root = node.getRootNode()
  return root instanceof ShadowRoot && root.host.localName === 'unison-player'
}

function siteSaysAd(video: HTMLVideoElement): boolean {
  const host = location.hostname
  if (/(?:^|\.)youtube(?:-nocookie)?\.com$/.test(host)) {
    return !!video.closest('.html5-video-player')?.classList.contains('ad-showing')
  }
  return false
}
