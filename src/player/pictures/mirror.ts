import type { Browser } from 'wxt/browser'
import type { Size } from '@/core/pictures/encoding'
import type { RawFrame } from '@/core/pictures/frames'
import type { MirrorEvent, MirrorIssue, MirrorRelayTarget, MirrorRequest, ParticipantView } from '@/core/protocol'
import type { Embed } from '@/player/embed'
import { onScopeDispose, shallowReactive, watch, watchEffect } from 'vue'
import { browser } from 'wxt/browser'
import { MIRROR_PORT, MIRROR_RELAY_PORT } from '@/core/protocol'
import { CopyPicture, showsCopies } from './copy-picture'
import { FramesHost } from './frames-host'
import { rawFormats, RawPicture, showsBitmaps } from './picture'
import { relayPort } from './relay-port'

/** The picture of a video in Unison, received from its tab. */
export interface Mirror {
  /** The received track (WebRTC), the frames the tab sends (`RawPicture`), or a copy of its video (`CopyPicture`). */
  stream: MediaStream | RawPicture | CopyPicture | null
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
/** The size asked for of a video no tile has shown yet. */
const FIRST_VIEW: Size = { width: 1280, height: 720 }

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
  private frames: RawPicture | null = null
  /** The token the tab's frames come under through a relay, for this connection, and how to stop taking them. */
  private token = ''
  private stopRelay: (() => void) | null = null
  /** A copy of the tab's video, where its page can be followed, and how to stop following. */
  private copy: { picture: CopyPicture, stop: () => void } | null = null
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
    /** Where frames are shown in a page (the page player), null where the player shows them itself. */
    private readonly host: FramesHost | null = null,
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

  /** The size shown changed; `now`: tell the tab at once (the player shows again). */
  viewChanged(now = false): void {
    if (this.viewTimer)
      clearTimeout(this.viewTimer)
    this.viewTimer = null
    const view = this.view()
    const sent = this.sentView
    if (sent && view.width === sent.width && view.height === sent.height)
      return
    const grows = !sent || view.width > sent.width || view.height > sent.height
    if (now && grows) {
      this.postView()
      return
    }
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
    let port: Browser.runtime.Port
    try {
      port = connectFrame(this.tabId, this.frameId)
    }
    catch {
      return this.reconnect()
    }
    this.port = port
    // Only a player tab reaches the hub the copy's port comes from.
    const copyToken = !this.host && !!browser.tabs?.connect && showsCopies()
      ? crypto.randomUUID()
      : ''
    port.onMessage.addListener((message) => {
      const event = message as MirrorEvent
      // Frames are handled as they come: queued behind signaling, they would wait for nothing.
      if (event.type === 'frame') {
        if (this.port === port)
          this.onFrame(event)
        return
      }
      if (event.type === 'relay') {
        // The host takes the relayed frames itself.
        if (this.port === port && this.host) {
          this.picture()
        }
        else if (this.port === port && !this.stopRelay) {
          const relay = relayPort(this.token)
          this.stopRelay = relay.stop
          this.picture().receive(relay.port)
        }
        return
      }
      if (event.type === 'copy' || event.type === 'clock') {
        if (this.port !== port)
          return
        if (event.type === 'copy')
          this.follow(copyToken, event.file)
        else
          this.copy?.picture.follow(event.clock)
        return
      }
      this.queue = this.queue.then(() => this.onMessage(port, event)).catch(() => {})
    })
    port.onDisconnect.addListener(() => {
      // Read, or Chrome logs it: the frame has no content script (yet), or the video went away.
      void browser.runtime.lastError
      if (this.port === port)
        this.reconnect()
    })
    // The page player (a content script) can't reach the hub that hands it relayed frames, but its host can;
    // without one, its tabs use WebRTC.
    const relayed = !!browser.tabs?.connect || !!this.host
    this.token = relayed
      ? crypto.randomUUID()
      : ''
    this.post({
      type: 'start',
      participantId: this.participantId,
      frames: this.token || undefined,
      formats: relayed
        ? rawFormats()
        : undefined,
      bitmaps: relayed && showsBitmaps(),
      copy: copyToken || undefined,
    })
    this.postView()
  }

  /** The WebRTC connection the tab offers (Chrome). */
  private peer(): RTCPeerConnection {
    if (this.pc)
      return this.pc
    const pc = new RTCPeerConnection()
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
      // Frames that didn't get through the relay come this way instead (Chrome).
      this.stopFrames()
      this.showing(new MediaStream([e.track]))
    })
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'connected')
        this.delay = RETRY_MS
      else if (pc.connectionState === 'failed' && this.pc === pc)
        this.reconnect()
    })
    return pc
  }

  private async onMessage(port: Browser.runtime.Port, message: MirrorEvent): Promise<void> {
    if (port !== this.port)
      return
    switch (message.type) {
      case 'offer': {
        const pc = this.peer()
        await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp })
        await pc.setLocalDescription()
        this.post({ type: 'answer', sdp: pc.localDescription!.sdp })
        break
      }
      case 'ice':
        await this.pc?.addIceCandidate(message.candidate).catch(() => {})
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

  /** A frame of a tab that sends its picture over the port (Firefox). */
  private onFrame(frame: RawFrame): void {
    this.picture().frame(frame)
  }

  /** The tab sends no pictures, but tells the `file` its video is, or hands over what its page appends to it under `token`. */
  private follow(token: string, file?: { url: string, duration: number }): void {
    if (!this.copy)
      this.copy = this.newCopy(token)
    if (file)
      this.copy.picture.load(file.url, file.duration)
  }

  private newCopy(token: string): NonNullable<MirrorSink['copy']> {
    const relay = relayPort(token)
    const picture = new CopyPicture(() => {
      this.showing(picture)
      this.delay = RETRY_MS
    }, () => {
      // Its last picture stays until the first the tab sends.
      picture.stop()
      this.post({ type: 'pictures' })
    })
    const { element } = picture
    element.addEventListener('resize', () => {
      // A video hidden in its tab doesn't know its size any more.
      if (this.copy?.picture === picture && element.videoWidth > 0) {
        this.state.width = element.videoWidth
        this.state.height = element.videoHeight
      }
    })
    relay.port.onmessage = ({ data }: MessageEvent<{ source?: MessagePort }>) => {
      if (data.source)
        picture.receive(data.source)
    }
    return { picture, stop: relay.stop }
  }

  /** The tab's pictures came: the player asked for them, or never had a copy of the video. */
  private onPicture(): void {
    if (!this.frames || this.state.stream === this.frames)
      return
    this.showing(this.frames)
    this.dropCopy()
  }

  private showing(stream: NonNullable<Mirror['stream']>): void {
    this.state.stream = stream
    // Up to its tiles from now on, if there are any.
    this.viewChanged()
  }

  private dropCopy(): void {
    this.copy?.stop()
    this.copy?.picture.close()
    this.copy = null
  }

  private stopFrames(): void {
    this.stopRelay?.()
    this.stopRelay = null
    this.frames?.close()
    this.frames = null
  }

  /** The picture of a tab that sends frames: it doesn't send them over WebRTC as well. */
  private picture(): RawPicture {
    if (!this.frames) {
      this.pc?.close()
      this.pc = null
      this.frames = new RawPicture(request => this.post(request), this.host, this.token, () => this.onPicture())
      if (!(this.state.stream instanceof CopyPicture))
        this.showing(this.frames)
      this.delay = RETRY_MS
    }
    return this.frames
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
    this.stopFrames()
    this.dropCopy()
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
  /** The size each was shown at last, by participant id. */
  const lastViews = new Map<string, Size>()

  /**
   * The largest size shown, empty when no tile shows the picture or the player is hidden: the tabs send nothing then.
   * Until a video has a picture, one is asked for all the same: its tile is hidden along with the controls for the lack
   * of it, and neither would ever come.
   */
  const viewOf = (id: string): Size => {
    let best: Size = { width: 0, height: 0 }
    if (document.hidden)
      return best
    if (!views.get(id)?.size && !mirrors.get(id)?.stream)
      return lastViews.get(id) ?? FIRST_VIEW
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

  let host: FramesHost | null = null
  /** The frame showing pictures sent as frames in a page, made once the first is needed. */
  const framesHost = () => {
    if (embed && !host && FramesHost.needed())
      host = new FramesHost(embed.root)
    return host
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
        lastViews.delete(id)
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
            if (view) {
              shown.set(tile, view)
              if (view.width && view.height)
                lastViews.set(p.id, view)
            }
            else {
              shown.delete(tile)
            }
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
        sinks.set(p.id, new MirrorSink(p.id, p.tabId!, p.frameId, state, () => viewOf(p.id), framesHost()))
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

  // A hidden player shows nothing: tabs stop sending a while after it was hidden, and start again as it shows.
  const onVisibility = () => {
    for (const sink of sinks.values())
      sink.viewChanged(!document.hidden)
  }
  document.addEventListener('visibilitychange', onVisibility)

  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    for (const id of [
      ...sinks.keys(),
    ])
      stop(id)
    host?.dispose()
  })
  return mirrors
}
