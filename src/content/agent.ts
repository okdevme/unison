import type { Browser } from 'wxt/browser'
import type { ContentScriptContext } from 'wxt/utils/content-script-context'
import type { BackgroundMessage, BindResponse, ContentMessage, FrameVideos, MirrorRequest, PollResponse } from '@/core/protocol'
import type { Candidate } from '@/core/types'
import { browser } from 'wxt/browser'
import { MIRROR_PORT, VIDEOS_PORT } from '@/core/protocol'
import { pagePlayer } from '@/page-player/api'
import { MirrorSource } from './mirror/source'
import { Highlighter } from './page/highlight'
import { TabLook } from './page/tab-look'
import { VideoController } from './video/controller'
import { describe, findVideos, signature, videoId } from './video/detector'
import { loadFirst } from './video/reload'

const SCAN_INTERVAL_MS = 1500
/** What videos do that may change which ones there are. */
const SCAN_EVENTS = [
  'play',
  'loadstart',
  'suspend',
  'loadedmetadata',
  'loadeddata',
  'emptied',
]

interface Binding {
  participantId: string
  candidateId: string
  controller: VideoController
}

/** Per-frame agent: reports videos found in the frame and drives the one bound to a participant. */
export class Agent {
  private binding: Binding | null = null
  /** Open while the background knows of videos in this frame (`VIDEOS_PORT`). */
  private port: Browser.runtime.Port | null = null
  private lastSignature = ''
  private scanTimer: number | null = null
  private highlighter = new Highlighter()
  /** Unison Player connections showing the bound video. */
  private mirrors = new Set<MirrorSource>()
  /** The tab's title and favicon while the Unison Player is open in it, in the top frame only. */
  private tabLook = new TabLook()

  constructor(private ctx: ContentScriptContext) {}

  start(): void {
    this.ctx.setInterval(() => this.scan(), SCAN_INTERVAL_MS)
    for (const type of SCAN_EVENTS)
      this.ctx.addEventListener(document, type as keyof DocumentEventMap, this.onMediaEvent, { capture: true })
    // The page may only be put away (back/forward cache), and tells its videos again once it is back.
    this.ctx.addEventListener(window, 'pagehide', () => this.leave())
    this.ctx.addEventListener(window, 'pageshow', (e) => {
      if ((e as PageTransitionEvent).persisted)
        this.scan(true)
    })

    const listener = (message: unknown, _sender: unknown, sendResponse: (response?: unknown) => void) => {
      const response = this.handle(message as BackgroundMessage)
      if (response === undefined)
        return false
      sendResponse(response)
      return false
    }
    browser.runtime.onMessage.addListener(listener)
    const onConnect = (port: Browser.runtime.Port) => {
      if (port.name === MIRROR_PORT)
        this.acceptMirror(port)
    }
    browser.runtime.onConnect.addListener(onConnect)
    this.ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(listener)
      browser.runtime.onConnect.removeListener(onConnect)
      this.unbind()
      this.leave()
      this.highlighter.clear()
      this.tabLook.restore()
    })
    this.scan()
  }

  /** The player names the participant it wants; it is shown only while this frame plays it. */
  private acceptMirror(port: Browser.runtime.Port): void {
    const start = (message: unknown) => {
      port.onMessage.removeListener(start)
      const request = message as MirrorRequest
      if (request.type !== 'start' || this.binding?.participantId !== request.participantId) {
        port.disconnect()
        return
      }
      const mirror = new MirrorSource(port, this.binding.controller, request.frames, request.formats, request.bitmaps, request.copy)
      this.mirrors.add(mirror)
      port.onDisconnect.addListener(() => this.mirrors.delete(mirror))
    }
    port.onMessage.addListener(start)
  }

  private handle(message: BackgroundMessage): BindResponse | PollResponse | { ok: boolean } | undefined {
    switch (message.type) {
      case 'bind':
        return this.bind(message.participantId, message.candidateId)
      case 'unbind':
        if (this.binding?.participantId === message.participantId)
          this.unbind()
        return { ok: true }
      case 'apply':
        if (this.binding?.participantId !== message.participantId)
          return { ok: false }
        this.binding.controller.apply(message.command)
        return { ok: true }
      case 'toggle':
        if (this.binding?.participantId !== message.participantId)
          return { ok: false }
        this.binding.controller.toggle()
        return { ok: true }
      case 'volume':
        if (this.binding?.participantId !== message.participantId)
          return { ok: false }
        this.binding.controller.setVolume(message.volume, message.muted)
        return { ok: true }
      case 'navigated':
        if (this.binding?.participantId !== message.participantId)
          return { ok: false }
        this.binding.controller.navigated(message.away)
        return { ok: true }
      case 'poll':
        if (this.binding?.participantId !== message.participantId)
          return { ok: false }
        return {
          ok: true,
          report: this.binding.controller.poll(),
        }
      case 'highlight':
        this.highlighter.show(message.candidateId
          ? this.findVideo(message.candidateId)
          : null)
        return { ok: true }
      case 'rescan':
        this.scan(true)
        return { ok: true }
      case 'load': {
        const video = this.findVideo(message.candidateId)
        if (video)
          void loadFirst(video)
        return { ok: !!video }
      }
      case 'open-page-player': {
        const player = pagePlayer()
        if (this.binding?.participantId !== message.participantId || !player)
          return { ok: false }
        player.open(message.participantId, this.binding.controller.video)
        return { ok: true }
      }
      case 'close-page-player':
        pagePlayer()?.close()
        return { ok: true }
      case 'decorate-tab':
        if (window !== window.top)
          return { ok: false }
        this.tabLook.apply(message.icon)
        return { ok: true }
      case 'undecorate-tab':
        this.tabLook.restore()
        return { ok: true }
    }
  }

  private bind(participantId: string, candidateId: string): BindResponse {
    const video = this.findVideo(candidateId)
    if (!video)
      return { ok: false }
    this.highlighter.clear()
    if (this.binding) {
      if (this.binding.participantId === participantId && this.binding.candidateId === candidateId) {
        return {
          ok: true,
          report: this.binding.controller.snapshot(),
        }
      }
      this.unbind()
    }
    const controller = new VideoController(video, {
      report: report => this.send({ type: 'report', participantId, report }),
      event: (event, report) => this.send({
        type: 'event',
        participantId,
        event,
        report,
      }),
      // The next episode, say: another video, which the background binds again only if it is the same one.
      changed: () => {
        if (this.binding?.participantId !== participantId)
          return
        this.unbind()
        // Tells the new duration along with the lost binding: the background would bind the video again otherwise.
        this.scan(true)
      },
      stayed: () => this.send({ type: 'stayed', participantId }),
    })
    this.binding = { participantId, candidateId, controller }
    return {
      ok: true,
      report: controller.snapshot(),
    }
  }

  private unbind(): void {
    if (this.binding)
      pagePlayer()?.close(this.binding.participantId)
    for (const mirror of this.mirrors)
      mirror.close()
    this.mirrors.clear()
    this.binding?.controller.dispose()
    this.binding = null
  }

  private readonly onMediaEvent = () => this.scheduleScan()

  private findVideo(candidateId: string): HTMLVideoElement | null {
    return findVideos().find(v => videoId(v) === candidateId) ?? null
  }

  private scheduleScan(): void {
    if (this.scanTimer !== null || this.ctx.isInvalid)
      return
    this.scanTimer = this.ctx.setTimeout(() => {
      this.scanTimer = null
      this.scan()
    }, 200)
  }

  private scan(force = false): void {
    if (this.ctx.isInvalid)
      return
    const videos = findVideos({
      deep: force,
      onShadowRoot: (root) => {
        for (const type of SCAN_EVENTS)
          root.addEventListener(type, this.onMediaEvent, { capture: true })
      },
    })
    if (this.binding && !this.binding.controller.video.isConnected)
      this.unbind()
    const candidates: Candidate[] = videos.map(describe)
    const sig = signature(candidates) + (this.binding
      ? `#${this.binding.participantId}`
      : '')
    if (!force && sig === this.lastSignature)
      return
    this.lastSignature = sig
    // The bound one goes unseen for a moment when it moves (into the page player).
    if (!candidates.length && !this.binding)
      return this.leave()
    this.tell({
      candidates,
      bound: this.binding
        ? { participantId: this.binding.participantId, candidateId: this.binding.candidateId }
        : null,
    })
  }

  private tell(videos: FrameVideos): void {
    try {
      this.port ??= this.openPort()
      this.port.postMessage(videos)
    }
    catch {
      // Closed just now: told over another one by the next scan.
      this.port = null
      this.lastSignature = ''
    }
  }

  private openPort(): Browser.runtime.Port {
    const port = browser.runtime.connect({ name: VIDEOS_PORT })
    // The background went to sleep. It asks for the videos once it needs them: opened again now, the port would
    // only keep it awake.
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError
      if (this.port === port)
        this.port = null
    })
    return port
  }

  /** There are no videos here (any more). */
  private leave(): void {
    this.port?.disconnect()
    this.port = null
  }

  private send(message: ContentMessage): void {
    if (this.ctx.isInvalid)
      return
    browser.runtime.sendMessage(message).catch(() => {})
  }
}
