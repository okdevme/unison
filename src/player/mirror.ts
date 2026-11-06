import type { Browser } from 'wxt/browser'
import type { MirrorEvent, MirrorIssue, MirrorRequest, ParticipantView } from '@/core/protocol'
import { onScopeDispose, shallowReactive, watch } from 'vue'
import { browser } from 'wxt/browser'
import { MIRROR_PORT } from '@/core/protocol'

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
}

const RETRY_MS = 1000
const MAX_RETRY_MS = 8000

/** One connection to a tab at a time, reconnecting until closed. */
class MirrorSink {
  private port: Browser.runtime.Port | null = null
  private pc: RTCPeerConnection | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private retry: ReturnType<typeof setTimeout> | null = null
  private delay = RETRY_MS
  private closed = false

  constructor(
    readonly participantId: string,
    readonly tabId: number,
    readonly frameId: number,
    private readonly state: Mirror,
  ) {
    this.connect()
  }

  close(): void {
    this.closed = true
    if (this.retry)
      clearTimeout(this.retry)
    this.teardown()
  }

  private connect(): void {
    if (this.closed)
      return
    const port = browser.tabs.connect(this.tabId, { frameId: this.frameId, name: MIRROR_PORT })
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

/** Pictures of the videos in Unison, by participant id. Connects while a video is bound in its tab. */
export function useMirrors(participants: () => readonly ParticipantView[]): ReadonlyMap<string, Mirror> {
  const mirrors = shallowReactive(new Map<string, Mirror>())
  const sinks = new Map<string, MirrorSink>()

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
        })
        mirrors.set(p.id, state)
      }
      const live = p.tabId !== null && p.status !== 'disconnected'
      const sink = sinks.get(p.id)
      if (sink && (!live || sink.tabId !== p.tabId || sink.frameId !== p.frameId))
        stop(p.id)
      if (live && !sinks.has(p.id))
        sinks.set(p.id, new MirrorSink(p.id, p.tabId!, p.frameId, state))
    }
  }, { immediate: true })

  onScopeDispose(() => {
    for (const id of [
      ...sinks.keys(),
    ])
      stop(id)
  })
  return mirrors
}
