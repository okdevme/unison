import type { Browser } from 'wxt/browser'
import type { MirrorEvent, MirrorIssue, MirrorRequest } from '@/core/protocol'
import { startFast } from '@/core/sdp'
import { SubtitleReader } from './subtitles'

type Capturable = HTMLVideoElement & {
  captureStream?: () => MediaStream
  mozCaptureStream?: () => MediaStream
}

/** Plenty for a local connection; the encoder still adapts to the CPU. */
const MAX_BITRATE = 20_000_000
const FROZEN_CHECK_MS = 1000

/** Firefox's mozCaptureStream silences the element for good, so its capture is kept and played back instead. */
const firefoxCaptures = new WeakMap<HTMLVideoElement, MediaStream>()

function replayAudio(stream: MediaStream): void {
  const audio = new Audio()
  const update = () => {
    audio.srcObject = new MediaStream(stream.getAudioTracks())
    audio.play().catch(() => {})
  }
  stream.addEventListener('addtrack', update)
  stream.addEventListener('removetrack', update)
  update()
}

function capture(video: HTMLVideoElement): { stream: MediaStream, firefox: boolean } | MirrorIssue {
  const v = video as Capturable
  try {
    if (v.captureStream) {
      return {
        stream: v.captureStream(),
        firefox: false,
      }
    }
    if (v.mozCaptureStream) {
      let stream = firefoxCaptures.get(video)
      if (!stream) {
        stream = v.mozCaptureStream()
        firefoxCaptures.set(video, stream)
        replayAudio(stream)
      }
      return { stream, firefox: true }
    }
    return 'unsupported'
  }
  catch (error) {
    const name = (error as { name?: string } | null)?.name
    return name === 'SecurityError'
      ? 'cross-origin'
      : name === 'NotSupportedError'
        ? 'protected'
        : 'unsupported'
  }
}

/**
 * Streams the picture of a bound video to the Unison Player over a local WebRTC connection, along with its size and
 * subtitles. The page keeps playing the sound. Lives as long as the player's port.
 */
export class MirrorSource {
  private readonly pc = new RTCPeerConnection()
  private readonly sender: RTCRtpSender
  private readonly abort = new AbortController()
  private readonly timer: ReturnType<typeof setInterval>
  private stream: MediaStream | null = null
  private firefox = false
  private subtitles: SubtitleReader | null = null
  /** Signaling is handled in order: a candidate must not overtake the description it belongs to. */
  private queue: Promise<unknown> = Promise.resolve()
  private frames = -1
  private stalls = 0
  private frozen = false
  private closed = false

  constructor(
    private readonly port: Browser.runtime.Port,
    private readonly video: HTMLVideoElement,
  ) {
    this.sender = this.pc.addTransceiver('video', { direction: 'sendonly' }).sender
    this.pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) {
        this.post({
          type: 'ice',
          candidate: e.candidate.toJSON(),
        })
      }
    })
    port.onMessage.addListener(message => this.enqueue(() => this.onMessage(message as MirrorRequest)))
    port.onDisconnect.addListener(() => this.close())
    this.timer = setInterval(() => this.checkFrozen(), FROZEN_CHECK_MS)
    this.attach()
    this.enqueue(async () => {
      await this.pc.setLocalDescription()
      this.post({ type: 'offer', sdp: this.pc.localDescription!.sdp })
    })
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    clearInterval(this.timer)
    this.abort.abort()
    this.subtitles?.dispose()
    this.pc.close()
    // Firefox captures are reused: stopping them would silence the page.
    if (this.stream && !this.firefox) {
      for (const track of this.stream.getTracks())
        track.stop()
    }
    try {
      this.port.disconnect()
    }
    catch {
      // Already disconnected.
    }
  }

  private attach(): void {
    const captured = capture(this.video)
    this.post({
      type: 'issue',
      issue: typeof captured === 'string'
        ? captured
        : null,
    })
    if (typeof captured === 'string')
      return
    const { stream, firefox } = captured
    this.stream = stream
    this.firefox = firefox
    const signal = this.abort.signal
    // Tracks are replaced when the element loads another source or plays again after ending.
    const sync = () => {
      if (!firefox) {
        for (const track of stream.getAudioTracks())
          track.stop()
      }
      const track = stream.getVideoTracks().find(t => t.readyState === 'live') ?? null
      if (track && track !== this.sender.track)
        this.sender.replaceTrack(track).catch(() => {})
    }
    stream.addEventListener('addtrack', sync, { signal })
    stream.addEventListener('removetrack', sync, { signal })
    sync()

    const size = () => {
      if (this.video.videoWidth > 0)
        this.post({ type: 'size', width: this.video.videoWidth, height: this.video.videoHeight })
    }
    this.video.addEventListener('resize', size, { signal })
    this.video.addEventListener('loadedmetadata', size, { signal })
    size()
    this.subtitles = new SubtitleReader(this.video, text => this.post({ type: 'subtitles', text }))
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch(() => {})
  }

  private async onMessage(message: MirrorRequest): Promise<void> {
    if (this.closed)
      return
    if (message.type === 'answer') {
      await this.pc.setRemoteDescription({
        type: 'answer',
        sdp: startFast(message.sdp),
      })
      const params = this.sender.getParameters()
      if (params.encodings?.length) {
        params.encodings = params.encodings.map(e => ({ ...e, maxBitrate: MAX_BITRATE }))
        await this.sender.setParameters(params).catch(() => {})
      }
    }
    else if (message.type === 'ice') {
      await this.pc.addIceCandidate(message.candidate).catch(() => {})
    }
  }

  /** Chrome stops decoding videos that stayed in a background tab for a while; capturing them then shows a still. */
  private checkFrozen(): void {
    const v = this.video
    const frames = v.getVideoPlaybackQuality?.().totalVideoFrames ?? -1
    const stalled = frames >= 0
      && frames === this.frames
      && document.visibilityState === 'hidden'
      && !v.paused
      && !v.seeking
      && v.readyState >= 3
    this.frames = frames
    this.stalls = stalled
      ? this.stalls + 1
      : 0
    const frozen = this.stalls >= 2
    if (frozen !== this.frozen) {
      this.frozen = frozen
      this.post({ type: 'frozen', frozen })
    }
  }

  private post(message: MirrorEvent): void {
    if (this.closed)
      return
    try {
      this.port.postMessage(message)
    }
    catch {
      this.close()
    }
  }
}
