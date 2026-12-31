import type { Candidate } from '@/core/types'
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

function deepScanShadowRoots(root: Document | ShadowRoot): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const shadow = (node as Element).shadowRoot
    if (shadow && !shadowRoots.has(shadow)) {
      shadowRoots.add(shadow)
      deepScanShadowRoots(shadow)
    }
  }
}

let lastDeepScan = 0

export function findVideos(): HTMLVideoElement[] {
  const now = Date.now()
  if (now - lastDeepScan > 10_000) {
    lastDeepScan = now
    deepScanShadowRoots(document)
  }
  const videos = [
    ...document.getElementsByTagName('video'),
  ]
  for (const root of shadowRoots) {
    if (!root.host.isConnected) {
      shadowRoots.delete(root)
      continue
    }
    videos.push(...root.querySelectorAll('video'))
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
    // Seeking a streaming player (YouTube) before its initial frame loads can strand it buffering
    // the old position. Leave metadata-only preloads alone: they may need a seek to load anything.
    loadingFirstFrame: video.readyState === 1 && video.preload === 'auto' && video.currentSrc.startsWith('blob:'),
    unloaded: isUnloaded(video),
  }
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
      c.unloaded,
    ].join(':'))
    .join('|')
}
