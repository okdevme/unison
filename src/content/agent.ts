import type { ContentScriptContext } from 'wxt/utils/content-script-context'
import type { BackgroundMessage, BindResponse, ContentMessage, PollResponse } from '@/core/protocol'
import type { Candidate } from '@/core/types'
import { browser } from 'wxt/browser'
import { VideoController } from './controller'
import { describe, findVideos, signature, videoId } from './detector'
import { Highlighter } from './highlight'

const SCAN_INTERVAL_MS = 1500

interface Binding {
  participantId: string
  candidateId: string
  controller: VideoController
}

/** Per-frame agent: reports videos found in the frame and drives the one bound to a participant. */
export class Agent {
  private binding: Binding | null = null
  private lastSignature = ''
  private scanTimer: number | null = null
  private highlighter = new Highlighter()

  constructor(private ctx: ContentScriptContext) {}

  start(): void {
    this.ctx.setInterval(() => this.scan(), SCAN_INTERVAL_MS)
    for (const type of ['play', 'loadedmetadata', 'emptied']) {
      this.ctx.addEventListener(document, type as keyof DocumentEventMap, () => this.scheduleScan(), { capture: true })
    }
    this.ctx.addEventListener(window, 'pagehide', () => this.send({ type: 'bye' }))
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
    this.ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(listener)
      this.binding?.controller.dispose()
      this.binding = null
      this.highlighter.clear()
    })
    this.scan()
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
      case 'poll':
        if (this.binding?.participantId !== message.participantId)
          return { ok: false }
        return {
          ok: true,
          report: this.binding.controller.snapshot(),
        }
      case 'highlight':
        this.highlighter.show(message.candidateId
          ? this.findVideo(message.candidateId)
          : null)
        return { ok: true }
      case 'rescan':
        this.scan(true)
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
    })
    this.binding = { participantId, candidateId, controller }
    return {
      ok: true,
      report: controller.snapshot(),
    }
  }

  private unbind(): void {
    this.binding?.controller.dispose()
    this.binding = null
  }

  private findVideo(candidateId: string): HTMLVideoElement | null {
    return findVideos().find(v => videoId(v) === candidateId) ?? null
  }

  private scheduleScan(): void {
    if (this.scanTimer !== null)
      return
    this.scanTimer = this.ctx.setTimeout(() => {
      this.scanTimer = null
      this.scan()
    }, 200)
  }

  private scan(force = false): void {
    if (this.ctx.isInvalid)
      return
    const videos = findVideos()
    if (this.binding && !this.binding.controller.video.isConnected) {
      const { participantId } = this.binding
      this.unbind()
      this.send({ type: 'unbound', participantId })
    }
    const candidates: Candidate[] = videos.map(describe)
    const sig = signature(candidates) + (this.binding
      ? `#${this.binding.participantId}`
      : '')
    if (!force && sig === this.lastSignature)
      return
    if (!force && !this.lastSignature && !candidates.length)
      return
    this.lastSignature = sig
    this.send({
      type: 'candidates',
      candidates,
      bound: this.binding
        ? { participantId: this.binding.participantId, candidateId: this.binding.candidateId }
        : null,
    })
  }

  private send(message: ContentMessage): void {
    if (this.ctx.isInvalid)
      return
    browser.runtime.sendMessage(message).catch(() => {})
  }
}
