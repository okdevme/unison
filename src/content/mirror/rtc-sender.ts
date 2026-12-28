import type { Encoding, Size } from '@/core/pictures/encoding'
import type { MirrorEvent } from '@/core/protocol'
import { encodingFor, rankCodecs } from '@/core/pictures/encoding'
import { highBitrate } from '@/core/pictures/sdp'
import { capture } from './capture'
import { pollFrames } from './poll-frames'

/** The picture is already sized to what the player shows: WebRTC must not shrink it or drop frames on top. */
const KEEP_PICTURE = 'maintain-framerate-and-resolution'

/** Put the codecs this device encodes in hardware first: software encoders fall behind on large pictures. */
async function preferHardware(transceiver: RTCRtpTransceiver, size: Size): Promise<void> {
  const codecs = RTCRtpSender.getCapabilities?.('video')?.codecs
  if (!codecs || !transceiver.setCodecPreferences)
    return
  const hardware = new Set<RTCRtpCodec>()
  const { maxBitrate } = encodingFor(size, null)
  await Promise.all(codecs.map(async (codec) => {
    try {
      const info = await navigator.mediaCapabilities.encodingInfo({
        type: 'webrtc',
        video: {
          contentType: codec.sdpFmtpLine
            ? `${codec.mimeType};${codec.sdpFmtpLine}`
            : codec.mimeType,
          width: size.width,
          height: size.height,
          bitrate: maxBitrate,
          framerate: 60,
        },
      })
      if (info.powerEfficient)
        hardware.add(codec)
    }
    catch {
      // Not a video codec, or the browser can't tell.
    }
  }))
  try {
    transceiver.setCodecPreferences(rankCodecs(codecs, hardware))
  }
  catch {
    // Keep the browser's order.
  }
}

export interface RtcHost {
  post: (message: MirrorEvent) => void
  /** Have the page load a video of another origin so that it can be read, and `retry` then; tells the player if not. */
  retryCrossOrigin: (retry: () => void) => void
}

/** Sends the picture of a video over a local WebRTC connection, for where frames don't get through (`RawSender`). */
export class RtcSender {
  private readonly pc = new RTCPeerConnection()
  private readonly transceiver = this.pc.addTransceiver('video', { direction: 'sendonly' })
  private readonly sender = this.transceiver.sender
  private readonly abort = new AbortController()
  private stream: MediaStream | null = null
  /** Frames read from the element one by one, when the browser can. */
  private polled: { track: MediaStreamTrack, stop: () => void } | null = null
  private firefox = false
  private negotiated = false
  /** The encoding last given to the sender, and the size of the picture it was for. */
  private encoding: { source: Size, encoding: Encoding } | null = null
  private closed = false

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly host: RtcHost,
  ) {
    this.pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) {
        host.post({
          type: 'ice',
          candidate: e.candidate.toJSON(),
        })
      }
    })
  }

  /** The picture comes from Firefox's own capture of the element, which doesn't count its frames any more then. */
  get capturedByFirefox(): boolean {
    return this.firefox
  }

  async start(): Promise<void> {
    this.read()
    const size = this.size()
    await preferHardware(this.transceiver, size.width > 0
      ? size
      : { width: 1920, height: 1080 })
    await this.pc.setLocalDescription()
    this.host.post({ type: 'offer', sdp: this.pc.localDescription!.sdp })
  }

  async answer(sdp: string): Promise<void> {
    await this.pc.setRemoteDescription({
      type: 'answer',
      sdp: highBitrate(sdp),
    })
    this.negotiated = true
  }

  async addCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    await this.pc.addIceCandidate(candidate).catch(() => {})
  }

  /** Encode the picture at the size the player shows it (`view`), with a bitrate to match. */
  async configure(view: Size | null): Promise<void> {
    if (this.closed || !this.negotiated)
      return
    const { sender } = this
    const source = this.size()
    const last = this.encoding
    const current = last && last.source.width === source.width && last.source.height === source.height
      ? last.encoding
      : null
    const target = encodingFor(source, view, current)
    if (current && JSON.stringify(target) === JSON.stringify(current))
      return
    // Parameters are only valid until the next task, so each attempt reads them again.
    const apply = (preference?: string) => {
      const params = sender.getParameters()
      if (!params.encodings?.length)
        return Promise.resolve()
      params.encodings = params.encodings.map(e => ({
        ...e,
        ...target,
      }))
      if (preference)
        Object.assign(params, { degradationPreference: preference })
      return sender.setParameters(params)
    }
    // Older browsers don't know the preference and reject it.
    await apply(KEEP_PICTURE).catch(() => apply()).catch(() => {})
    this.encoding = { source, encoding: target }
  }

  close(): void {
    this.closed = true
    this.abort.abort()
    this.polled?.stop()
    this.pc.close()
    // Firefox captures are reused: stopping them would silence the page.
    if (this.stream && !this.firefox) {
      for (const track of this.stream.getTracks())
        track.stop()
    }
  }

  /** Each frame once, where the browser can; the element's own capture otherwise, or once reading frames fails. */
  private read(): void {
    this.polled = pollFrames(this.video, () => {
      this.polled = null
      if (!this.closed)
        this.capture()
    })
    if (this.polled) {
      this.host.post({ type: 'issue', issue: null })
      this.sender.replaceTrack(this.polled.track).catch(() => {})
    }
    else {
      this.capture()
    }
  }

  /** Send the element's own capture, or tell why it can't be captured. */
  private capture(): void {
    const captured = capture(this.video)
    if (captured === 'cross-origin')
      return this.host.retryCrossOrigin(() => this.read())
    this.host.post({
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
    const signal = this.abort.signal
    stream.addEventListener('addtrack', sync, { signal })
    stream.addEventListener('removetrack', sync, { signal })
    sync()
  }

  private size(): Size {
    return { width: this.video.videoWidth, height: this.video.videoHeight }
  }
}
