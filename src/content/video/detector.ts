import type { Candidate } from '@/core/types'
import { adOver, playerRoot } from './interruptions'
import { Media } from './media'
import { isUnloaded } from './reload'

let nextId = 1
const ids = new WeakMap<HTMLVideoElement, string>()

export function videoId(video: HTMLVideoElement): string {
  let id = ids.get(video)
  if (!id) {
    id = `v${nextId++}-${Math.random().toString(36).slice(2, 7)}`
    ids.set(video, id)
  }
  return id
}

/** Shadow roots discovered by the deep scan, re-checked on every light scan. */
const shadowRoots = new Set<ShadowRoot>()
/** Those a video was seen in, whose media events are listened to: they don't leave a shadow root. */
const watched = new WeakSet<ShadowRoot>()

/**
 * Deep scans look at every element of the page, which takes 0.3 to 1 ms on YouTube, VK and archive.org: done with every
 * scan, unless they are slow (at most 1 % of the page's time), but never further apart than this, ms.
 */
const MAX_DEEP_SCAN_GAP = 3000

/** Known roots are looked through again too: players fill theirs late (archive.org, VK). */
function deepScanShadowRoots(root: Document | ShadowRoot): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const shadow = (node as Element).shadowRoot
    if (shadow) {
      shadowRoots.add(shadow)
      deepScanShadowRoots(shadow)
    }
  }
}

let nextDeepScan = 0

export interface FindOptions {
  /** Look for new shadow roots now, however long that took last. */
  deep?: boolean
  /** Called for each shadow root a video is first found in. */
  onShadowRoot?: (root: ShadowRoot) => void
}

export function findVideos({ deep = false, onShadowRoot }: FindOptions = {}): HTMLVideoElement[] {
  const start = performance.now()
  if (deep || start >= nextDeepScan) {
    deepScanShadowRoots(document)
    const end = performance.now()
    nextDeepScan = end + Math.min(MAX_DEEP_SCAN_GAP, (end - start) * 100)
  }
  const videos = [
    ...document.getElementsByTagName('video'),
  ]
  for (const root of shadowRoots) {
    if (!root.host.isConnected) {
      shadowRoots.delete(root)
      continue
    }
    const inside = root.querySelectorAll('video')
    videos.push(...inside)
    if (inside.length && onShadowRoot && !watched.has(root)) {
      watched.add(root)
      onShadowRoot(root)
    }
  }
  return videos
}

function isVisible(video: HTMLVideoElement, rect: DOMRect): boolean {
  if (rect.width < 2 || rect.height < 2)
    return false
  const style = getComputedStyle(video)
  return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05
}

export function describe(video: HTMLVideoElement): Candidate {
  const rect = video.getBoundingClientRect()
  // The content, as the page's player tells it where the element doesn't (see `Media`).
  const media = Media.of(video)
  const duration = media.duration
  return {
    id: videoId(video),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    visible: isVisible(video, rect),
    duration: Number.isFinite(duration)
      ? duration
      : duration === Infinity
        ? -1
        : 0,
    currentTime: media.time,
    paused: video.paused,
    readyState: video.readyState,
    loadingFirstFrame: isLoadingFirstFrame(video),
    source: sourceOf(video),
    ad: isAd(video),
    unloaded: isUnloaded(video),
  }
}

/** Since when streams have told their length, but shown no frame. */
const lengthKnownAt = new WeakMap<HTMLVideoElement, number>()
/**
 * A stream without a frame this long after it told its length is waiting for something else, ms. YouTube took 8 s on a slow
 * connection.
 */
const FIRST_FRAME_MS = 20_000

/**
 * Seeking a streaming player (YouTube) before its initial frame loads can strand it buffering the old position. Leave
 * metadata-only preloads alone: they may need a seek to load anything. Only the attribute tells them: without one,
 * `preload` is the browser's default, which is `metadata` in Chrome.
 */
export function isLoadingFirstFrame(video: HTMLVideoElement): boolean {
  if (video.readyState !== HTMLMediaElement.HAVE_METADATA || !video.currentSrc.startsWith('blob:')
    || /^(?:none|metadata)$/i.test(video.getAttribute('preload') ?? '')) {
    lengthKnownAt.delete(video)
    return false
  }
  const since = lengthKnownAt.get(video) ?? Date.now()
  lengthKnownAt.set(video, since)
  return Date.now() - since < FIRST_FRAME_MS
}

/** Where the video is loaded from, without what differs each time (signatures); undefined for streams. */
function sourceOf(video: HTMLVideoElement): string | undefined {
  try {
    const url = new URL(video.currentSrc)
    return /^https?:$/.test(url.protocol)
      ? url.origin + url.pathname
      : undefined
  }
  catch {
    return undefined
  }
}

/** An ad played in an element of its own, over the video the page is about. */
function isAd(video: HTMLVideoElement): boolean {
  if (video.paused && !video.currentTime)
    return false
  const root = playerRoot(video)
  return Array.from(root.querySelectorAll('video')).some(v => v !== video && adOver(v, root) === video)
}

/** Signature that changes only when a candidate meaningfully changes. */
export function signature(candidates: Candidate[]): string {
  return candidates
    .map(c => [
      c.id,
      c.width,
      c.height,
      c.visible,
      Math.round(c.duration),
      c.paused,
      c.readyState >= 1,
      c.loadingFirstFrame,
      c.source,
      c.ad,
      c.unloaded,
    ].join(':'))
    .join('|')
}
