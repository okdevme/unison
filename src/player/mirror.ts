import type { Browser } from 'wxt/browser'
import type { Embed } from './embed'
import type { Size } from '@/core/encoding'
import type { MirrorEvent, MirrorIssue, MirrorRelayTarget, MirrorRequest, ParticipantView } from '@/core/protocol'
import { onScopeDispose, shallowReactive, watch, watchEffect } from 'vue'
import { browser } from 'wxt/browser'
import { MIRROR_PORT, MIRROR_RELAY_PORT } from '@/core/protocol'

/** The picture of a video in Unison, received from its tab. */
export interface Mirror {
  stream: MediaStream | null
  /** Why the picture cannot be shown. */
  issue: MirrorIssue | null
  /** The browser stopped decoding the picture while its tab is in the background. */
  frozen: boolean
  subtitles: string | null
  /** Size of the original picture, 0 until known. */
  width: number
  height: number
  /**
   * Report the device pixels a tile shows the picture at, null once it no longer does. The tab sends the picture at
   * the largest size shown and pauses it while no tile shows it.
   */
  show: (tile: object, view: Size | null) => void
}

const RETRY_MS = 1000
const MAX_RETRY_MS = 8000
/**
 * Sizes are sent once they settle, as each one can make the tab reconfigure its encoder: quickly when the picture must
 * grow, slowly when it could shrink or pause, so switching layouts back and forth leaves the encoder alone.
 */
const GROW_DELAY_MS = 250
const SHRINK_DELAY_MS = 3000

/** A port to the content script of a frame; through the background where tabs can't be reached (the page player). */
function connectFrame(tabId: number, frameId: number): Browser.runtime.Port {
  if (browser.tabs?.connect)
    return browser.tabs.connect(tabId, { frameId, name: MIRROR_PORT })
  const port = browser.runtime.connect({ name: MIRROR_RELAY_PORT })
  port.postMessage({ tabId, frameId } satisfies MirrorRelayTarget)
  return port
}

/** One connection to a tab at a time, reconnecting until closed. */
class MirrorSink {
  private port: Browser.runtime.Port | null = null
  private pc: RTCPeerConnection | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private retry: ReturnType<typeof setTimeout> | null = null
  private delay = RETRY_MS
  private viewTimer: ReturnType<typeof setTimeout> | null = null
  /** The size the tab was last told, for this connection. */
  private sentView: Size | null = null
  private closed = false

  constructor(
    readonly participantId: string,
    readonly tabId: number,
    readonly frameId: number,
    private readonly state: Mirror,
    private readonly view: () => Size,
  ) {
    this.connect()
  }

  close(): void {
    this.closed = true
    if (this.retry)
      clearTimeout(this.retry)
    if (this.viewTimer)
      clearTimeout(this.viewTimer)
    this.teardown()
  }

  viewChanged(): void {
    if (this.viewTimer)
      clearTimeout(this.viewTimer)
    this.viewTimer = null
    const view = this.view()
    const sent = this.sentView
    if (sent && view.width === sent.width && view.height === sent.height)
      return
    const grows = !sent || view.width > sent.width || view.height > sent.height
    this.viewTimer = setTimeout(() => {
      this.viewTimer = null
      this.postView()
    }, grows
      ? GROW_DELAY_MS
      : SHRINK_DELAY_MS)
  }

  private postView(): void {
    this.sentView = this.view()
    this.post({
      type: 'view',
      ...this.sentView,
    })
  }

  private connect(): void {
    if (this.closed)
      return
    const port = connectFrame(this.tabId, this.frameId)
    const pc = new RTCPeerConnection()
    this.port = port
    this.pc = pc
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) {
        this.post({
          type: 'ice',
          candidate: e.candidate.toJSON(),
        })
      }
    })
    pc.addEventListener('track', (e) => {
      // The pictures are watched next to the sound of their tabs: keep the delay low.
      const receiver = e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null }
      if ('jitterBufferTarget' in receiver)
        receiver.jitterBufferTarget = 0
      this.state.stream = new MediaStream([e.track])
    })
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'connected')
        this.delay = RETRY_MS
      else if (pc.connectionState === 'failed' && this.pc === pc)
        this.reconnect()
    })
    port.onMessage.addListener((message) => {
      this.queue = this.queue.then(() => this.onMessage(pc, message as MirrorEvent)).catch(() => {})
    })
    port.onDisconnect.addListener(() => {
      // Read, or Chrome logs it: the frame has no content script (yet), or the video went away.
      void browser.runtime.lastError
      if (this.port === port)
        this.reconnect()
    })
    this.post({ type: 'start', participantId: this.participantId })
    this.postView()
  }

  private async onMessage(pc: RTCPeerConnection, message: MirrorEvent): Promise<void> {
    if (pc !== this.pc)
      return
    switch (message.type) {
      case 'offer':
        await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp })
        await pc.setLocalDescription()
        this.post({ type: 'answer', sdp: pc.localDescription!.sdp })
        break
      case 'ice':
        await pc.addIceCandidate(message.candidate).catch(() => {})
        break
      case 'size':
        this.state.width = message.width
        this.state.height = message.height
        break
      case 'subtitles':
        this.state.subtitles = message.text
        break
      case 'frozen':
        this.state.frozen = message.frozen
        break
      case 'issue':
        this.state.issue = message.issue
        break
    }
  }

  private post(message: MirrorRequest): void {
    try {
      this.port?.postMessage(message)
    }
    catch {
      this.reconnect()
    }
  }

  private teardown(): void {
    const port = this.port
    this.port = null
    try {
      port?.disconnect()
    }
    catch {
      // Already gone.
    }
    this.pc?.close()
    this.pc = null
    this.state.stream = null
    this.state.frozen = false
    this.state.subtitles = null
  }

  private reconnect(): void {
    this.teardown()
    if (this.closed || this.retry)
      return
    this.retry = setTimeout(() => {
      this.retry = null
      this.connect()
    }, this.delay)
    this.delay = Math.min(this.delay * 2, MAX_RETRY_MS)
  }
}

/**
 * Pictures of the videos in Unison, by participant id. Connects while a video is bound in its tab. The video of the
 * page the player is embedded in (`embed`) is shown by the page itself: only its size and subtitles are taken.
 */
export function useMirrors(
  participants: () => readonly ParticipantView[],
  embed: Embed | null = null,
): ReadonlyMap<string, Mirror> {
  const mirrors = shallowReactive(new Map<string, Mirror>())
  const sinks = new Map<string, MirrorSink>()
  /** Sizes shown by each tile, by participant id. */
  const views = new Map<string, Map<object, Size>>()

  /** The largest size shown, empty when no tile shows the picture. */
  const viewOf = (id: string): Size => {
    let best: Size = { width: 0, height: 0 }
    for (const size of views.get(id)?.values() ?? []) {
      if (size.width * size.height > best.width * best.height)
        best = size
    }
    return best
  }

  const stop = (id: string) => {
    sinks.get(id)?.close()
    sinks.delete(id)
  }

  watch(participants, (list) => {
    const present = new Set(list.map(p => p.id))
    for (const id of [
      ...mirrors.keys(),
    ]) {
      if (!present.has(id)) {
        stop(id)
        mirrors.delete(id)
        views.delete(id)
      }
    }
    for (const p of list) {
      let state = mirrors.get(p.id)
      if (!state) {
        state = shallowReactive<Mirror>({
          stream: null,
          issue: null,
          frozen: false,
          subtitles: null,
          width: 0,
          height: 0,
          show: (tile, view) => {
            if (mirrors.get(p.id) !== state)
              return
            const shown = views.get(p.id) ?? new Map<object, Size>()
            views.set(p.id, shown)
            if (view)
              shown.set(tile, view)
            else
              shown.delete(tile)
            sinks.get(p.id)?.viewChanged()
          },
        })
        mirrors.set(p.id, state)
      }
      const live = p.tabId !== null && p.status !== 'disconnected' && p.id !== embed?.participantId
      const sink = sinks.get(p.id)
      if (sink && (!live || sink.tabId !== p.tabId || sink.frameId !== p.frameId))
        stop(p.id)
      if (live && !sinks.has(p.id))
        sinks.set(p.id, new MirrorSink(p.id, p.tabId!, p.frameId, state, () => viewOf(p.id)))
    }
  }, { immediate: true })

  if (embed) {
    watchEffect(() => {
      const state = mirrors.get(embed.participantId)
      if (!state)
        return
      state.width = embed.size.value.width
      state.height = embed.size.value.height
      state.subtitles = embed.subtitles.value
    })
  }

  onScopeDispose(() => {
    for (const id of [
      ...sinks.keys(),
    ])
      stop(id)
  })
  return mirrors
}
