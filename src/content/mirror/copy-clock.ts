import type { CopyClock } from '@/core/copy/protocol'
import { ticks } from '@/content/ticks'
import { PlaybackClock } from '@/core/timing/playback-clock'
import { WallClock } from '@/core/timing/wall-clock'

/** Firefox moves `currentTime` on every 40 ms: looked at this often, the furthest reading is close. */
const LOOK_MS = 20
/** The player is told where the video is this often, and at once when it plays, pauses or seeks. */
const TELL_MS = 500
/** Until it has been looked at for this long, the time isn't certain enough: told again sooner. */
const SETTLE_MS = 100
const HAVE_CURRENT_DATA = 2
const HAVE_FUTURE_DATA = 3

/** Tells where `video` is, for its copy in the player to follow, until stopped. */
export function tellClock(video: HTMLVideoElement, tell: (clock: CopyClock) => void): () => void {
  const clock = new PlaybackClock()
  const wall = new WallClock()
  const abort = new AbortController()
  let next = 0
  /** Where the video stood last. Told to play, it goes on from there only once its sound does, up to 200 ms later. */
  let stood: number | null = null
  let wasStill = true
  const look = () => {
    const now = performance.now()
    wall.sample(now)
    let time = video.currentTime
    const waiting = video.seeking || video.readyState < HAVE_CURRENT_DATA
    if (waiting || video.paused || video.ended || video.readyState < HAVE_FUTURE_DATA)
      stood = time
    else if (time !== stood)
      stood = null
    const still = stood !== null
    if (still)
      clock.reset()
    else
      time = clock.read(time, now, video.playbackRate)
    const changed = still !== wasStill
    if (now < next && !changed)
      return
    wasStill = still
    next = now + (changed
      ? SETTLE_MS
      : TELL_MS)
    tell({
      time,
      at: wall.of(now),
      rate: video.playbackRate,
      still,
      waiting,
    })
  }
  const changed = () => {
    next = 0
    look()
  }
  for (const type of [
    'play',
    'playing',
    'pause',
    'seeking',
    'seeked',
    'ratechange',
    'waiting',
    'ended',
    'loadeddata',
  ])
    video.addEventListener(type, changed, { signal: abort.signal })
  const timer = ticks(LOOK_MS, look)
  changed()
  return () => {
    abort.abort()
    timer.stop()
  }
}
