import type { MirrorIssue } from '@/core/protocol'

type Capturable = HTMLVideoElement & {
  captureStream?: () => MediaStream
  mozCaptureStream?: () => MediaStream
}

/** Firefox's mozCaptureStream silences the element for good, so its capture is kept and played back instead. */
const firefoxCaptures = new WeakMap<HTMLVideoElement, MediaStream>()

/** The replay follows the element's volume: the capture itself is taken before it. */
function replayAudio(video: HTMLVideoElement, stream: MediaStream): void {
  const audio = new Audio()
  const sound = () => {
    audio.volume = video.volume
    audio.muted = video.muted
  }
  video.addEventListener('volumechange', sound)
  sound()
  const update = () => {
    audio.srcObject = new MediaStream(stream.getAudioTracks())
    audio.play().catch(() => {})
  }
  stream.addEventListener('addtrack', update)
  stream.addEventListener('removetrack', update)
  update()
}

/** The stream of what the element shows and plays, or why there is none. */
export function capture(video: HTMLVideoElement): { stream: MediaStream, firefox: boolean } | MirrorIssue {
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
        replayAudio(video, stream)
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
