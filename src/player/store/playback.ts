import type { ComputedRef, Ref } from 'vue'
import type { ParticipantView, UiMessage, ViewState } from '@/core/protocol'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
/** Frame step while paused, s. */
const FRAME = 1 / 30

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

/**
 * The playhead moves no more often than this, s: each move has the browser put the page together once more, next to the
 * pictures' 60 times a second.
 */
const MIN_PLAYHEAD_STEP = 1 / 4

/**
 * Timeline position between state updates: `now()` exactly, `time` for showing it. `time` moves only when the
 * playhead moves by a device pixel on a timeline as wide as the window, or a second, whichever is sooner: moved in
 * every animation frame, it made Firefox paint the whole player 165 times a second (a few % of the CPU, and as much
 * on the GPU), for a line that moves a pixel every few seconds.
 *
 * It rests while the controls are `hidden`: moves nobody sees change the page as well.
 */
function usePlayhead(state: () => ViewState | null, span: () => number, hidden: () => boolean) {
  const time = ref(0)
  let base = {
    time: 0,
    at: 0,
    rate: 1,
    playing: false,
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const now = () => base.playing
    ? base.time + ((performance.now() - base.at) / 1000) * base.rate
    : base.time
  const update = () => {
    clearTimeout(timer)
    if (hidden())
      return
    const t = now()
    if (!base.playing || base.rate <= 0) {
      time.value = t
      return
    }
    const step = Math.min(1, Math.max(MIN_PLAYHEAD_STEP, span() / Math.max(1, window.innerWidth * devicePixelRatio)))
    const shown = Math.floor(t / step) * step
    time.value = shown
    timer = setTimeout(update, Math.max(MIN_PLAYHEAD_STEP * 1000, (shown + step - t) / base.rate * 1000))
  }
  watch(state, (s) => {
    if (!s)
      return
    base = {
      time: s.timeline,
      at: performance.now(),
      rate: s.rate,
      playing: s.phase === 'playing' && !s.waiting,
    }
    update()
  })
  watch(hidden, update)
  onBeforeUnmount(() => clearTimeout(timer))
  return { time, now }
}

export interface PlaybackHost {
  state: Readonly<Ref<ViewState | null>>
  participants: ComputedRef<ParticipantView[]>
  anchor: ComputedRef<ParticipantView | null>
  send: (message: UiMessage) => void
  /** The controls are hidden. */
  hidden: () => boolean
}

/** The timeline as the player shows it, and what its controls do to it. */
export function createPlayback({ state, participants, anchor, send, hidden }: PlaybackHost) {
  const phase = computed(() => state.value?.phase ?? 'paused')
  /** Playing, but no video is there to play the timeline right now. */
  const waiting = computed(() => state.value?.waiting ?? false)

  const rate = computed(() => state.value?.rate ?? 1)

  const finished = computed(() => state.value?.finished ?? false)

  /** Timeline span covered by the synced videos. */
  const range = computed(() => {
    let start = 0
    let end = anchor.value?.duration ?? 0
    for (const p of participants.value) {
      if (p.offset === null)
        continue
      start = Math.min(start, p.offset)
      if (p.duration && p.duration > 0)
        end = Math.max(end, p.offset + p.duration)
    }
    return {
      start,
      end: Math.max(start, end),
    }
  })

  const { time: playhead, now } = usePlayhead(
    () => state.value,
    () => range.value.end - range.value.start,
    hidden,
  )

  function togglePlay() {
    if (anchor.value) {
      send({
        type: phase.value === 'paused'
          ? 'play'
          : 'pause',
      })
    }
  }

  function seek(time: number) {
    if (anchor.value) {
      send({
        type: 'seek',
        time: clamp(time, range.value.start, range.value.end),
      })
    }
  }

  function stepFrame(direction: 1 | -1) {
    if (phase.value === 'paused')
      seek(now() + direction * FRAME)
  }

  function setRate(value: number) {
    if (anchor.value)
      send({ type: 'set-rate', rate: value })
  }

  function changeSpeed(direction: 1 | -1) {
    const closest = SPEEDS.reduce((best, s, i) => (Math.abs(s - rate.value) < Math.abs(SPEEDS[best] - rate.value)
      ? i
      : best), 0)
    setRate(SPEEDS[clamp(closest + direction, 0, SPEEDS.length - 1)])
  }

  return {
    phase,
    waiting,
    rate,
    finished,
    playhead,
    /** The exact timeline position (`playhead` moves in steps), for seeking from. */
    now,
    range,
    togglePlay,
    seek,
    stepFrame,
    setRate,
    changeSpeed,
  }
}
