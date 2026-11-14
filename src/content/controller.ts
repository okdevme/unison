import type { ApplyCommand, PlaybackReport, UserEvent, UserEventKind } from '@/core/types'
import { isInterrupted } from './interruptions'

/** How long an expected media event caused by Unison is waited for, ms. */
const EXPECT_MS = 2000
/** Seeks smaller than this compared to natural progression are ignored (player gap nudges), s. */
const MIN_USER_SEEK = 0.5
const REPORT_INTERVAL_MS = 500

export interface ControllerHost {
  report: (report: PlaybackReport) => void
  event: (event: UserEvent, report: PlaybackReport) => void
}

/** Drives one bound video element: reports its state, applies commands, tells user actions apart. */
export class VideoController {
  private expect = { play: 0, pause: 0, seek: 0, rate: 0 }
  private expectedRate = 1
  private baseRate: number | null = null
  /** Between 'seeking' and 'seeked'; timeupdate fires in between with the new position. */
  private inSeek = false
  private waiting = false
  private blocked = false
  private awaitingStart = false
  private rateLocked = false
  /** The element met encrypted media. */
  private encrypted = false
  private lastRateSetAt = 0
  private lastReportAt = 0
  private sample = {
    time: 0,
    at: 0,
    paused: true,
    rate: 1,
  }

  private expectedDuration: number
  private readonly abort = new AbortController()

  constructor(
    readonly video: HTMLVideoElement,
    private host: ControllerHost,
  ) {
    this.expectedDuration = Number.isFinite(video.duration)
      ? video.duration
      : 0
    this.takeSample()
    const on = (type: string, fn: () => void) => video.addEventListener(type, fn, { signal: this.abort.signal })
    on('play', () => this.onPlay())
    on('playing', () => this.onPlaying())
    on('pause', () => this.onPause())
    on('seeking', () => this.onSeeking())
    on('seeked', () => this.onSeeked())
    on('ratechange', () => this.onRateChange())
    on('volumechange', () => this.sendReport())
    // Protected media tells of itself; its keys may be set only afterwards, which the next report shows.
    on('encrypted', () => {
      this.encrypted = true
      this.sendReport()
    })
    on('waiting', () => {
      this.waiting = true
      this.sendReport()
    })
    on('timeupdate', () => {
      if (!this.inSeek)
        this.takeSample()
      if (Date.now() - this.lastReportAt >= REPORT_INTERVAL_MS)
        this.sendReport()
    })
    for (const type of [
      'canplay',
      'canplaythrough',
      'durationchange',
      'ended',
      'emptied',
      'loadedmetadata',
    ]) {
      on(type, () => {
        if (type === 'durationchange' || type === 'loadedmetadata')
          this.learnDuration()
        this.sendReport()
      })
    }
  }

  dispose(): void {
    this.abort.abort()
    if (!this.rateLocked && this.baseRate !== null && Math.abs(this.video.playbackRate - this.baseRate) > 1e-3) {
      // Drop drift correction, keep the base rate.
      this.video.playbackRate = this.baseRate
    }
  }

  snapshot(): PlaybackReport {
    const v = this.video
    return {
      at: Date.now(),
      time: v.currentTime,
      paused: v.paused,
      rate: v.playbackRate,
      readyState: v.readyState,
      seeking: v.seeking,
      waiting: !v.paused && (this.waiting || v.readyState < 3),
      duration: Number.isFinite(v.duration)
        ? v.duration
        : v.duration === Infinity
          ? -1
          : 0,
      interrupted: this.interrupted(),
      blocked: this.blocked,
      ended: v.ended,
      rateLocked: this.rateLocked,
      volume: v.volume,
      muted: v.muted,
      protected: this.encrypted || !!v.mediaKeys,
    }
  }

  apply(cmd: ApplyCommand): void {
    const v = this.video
    if (this.interrupted())
      return
    const now = Date.now()
    if (cmd.baseRate !== undefined)
      this.baseRate = cmd.baseRate

    if (cmd.rate !== undefined && !this.rateLocked && Math.abs(v.playbackRate - cmd.rate) > 1e-3) {
      this.expect.rate = now + EXPECT_MS
      this.expectedRate = cmd.rate
      this.lastRateSetAt = now
      v.playbackRate = cmd.rate
    }
    else if (cmd.rate !== undefined) {
      this.expectedRate = cmd.rate
    }

    if (cmd.time !== undefined) {
      const rate = cmd.rate ?? v.playbackRate
      let target = cmd.paused === false
        ? cmd.time + ((now - cmd.at) / 1000) * rate
        : cmd.time
      if (Number.isFinite(v.duration))
        target = Math.min(target, Math.max(0, v.duration - 0.05))
      target = Math.max(0, target)
      if (Math.abs(v.currentTime - target) > (cmd.seekThreshold ?? 0.1)) {
        this.expect.seek = now + EXPECT_MS
        v.currentTime = target
      }
    }

    if (cmd.paused === true && !v.paused) {
      this.expect.pause = now + EXPECT_MS
      this.awaitingStart = false
      v.pause()
    }
    else if (cmd.paused === false && v.paused) {
      this.expect.play = now + EXPECT_MS
      v.play().then(
        () => {
          this.blocked = false
        },
        (error: unknown) => {
          if ((error as { name?: string } | null)?.name === 'NotAllowedError') {
            this.blocked = true
            this.expect.play = 0
            this.sendReport()
          }
        },
      )
    }
  }

  /** Play or pause like a click on the video: not expected, so it is reported as a user action. */
  toggle(): void {
    if (this.interrupted())
      return
    if (this.video.paused)
      this.video.play().catch(() => {})
    else this.video.pause()
  }

  /** Sets the sound of the video; reported back through 'volumechange'. */
  setVolume(volume?: number, muted?: boolean): void {
    const v = this.video
    if (volume !== undefined && Number.isFinite(volume))
      v.volume = Math.min(1, Math.max(0, volume))
    if (muted !== undefined && muted !== v.muted) {
      // The autoplay policy may pause a video unmuted without a user gesture in its page: that pause is not the
      // user's, and resuming it is left to the engine (which reports it as blocked if play() is refused).
      const playing = !v.paused
      if (!muted && playing)
        this.expect.pause = Date.now() + EXPECT_MS
      v.muted = muted
      // Chrome pauses right in the setter; a video still playing keeps a later user pause from being swallowed.
      if (playing && !v.paused)
        this.expect.pause = 0
    }
  }

  sendReport(): void {
    this.lastReportAt = Date.now()
    this.host.report(this.snapshot())
  }

  // ------------------------------------------------------------------ events

  private interrupted(): boolean {
    return isInterrupted(this.video, this.expectedDuration)
  }

  private learnDuration(): void {
    const d = this.video.duration
    if (!Number.isFinite(d) || d <= 0 || this.interrupted())
      return
    if (d > this.expectedDuration)
      this.expectedDuration = d
  }

  private consume(kind: keyof VideoController['expect']): boolean {
    const pending = this.expect[kind] > Date.now()
    this.expect[kind] = 0
    return pending
  }

  private emit(kind: UserEventKind): void {
    if (this.interrupted())
      return
    const report = this.snapshot()
    this.host.event({
      kind,
      at: report.at,
      time: report.time,
      rate: report.rate,
    }, report)
    this.lastReportAt = report.at
  }

  private takeSample(): void {
    const v = this.video
    this.sample = {
      time: v.currentTime,
      at: Date.now(),
      paused: v.paused,
      rate: v.playbackRate,
    }
  }

  private onPlay(): void {
    this.waiting = false
    if (this.consume('play')) {
      this.takeSample()
      return this.sendReport()
    }
    this.blocked = false
    this.awaitingStart = true
    this.takeSample()
    this.emit('play')
  }

  private onPlaying(): void {
    this.waiting = false
    this.blocked = false
    this.takeSample()
    if (this.awaitingStart) {
      this.awaitingStart = false
      this.emit('started')
    }
    else {
      this.sendReport()
    }
  }

  private onPause(): void {
    this.waiting = false
    this.awaitingStart = false
    const ours = this.consume('pause')
    this.takeSample()
    if (ours || this.video.ended)
      return this.sendReport()
    this.emit('pause')
  }

  /**
   * User seeks are reported on 'seeking', not 'seeked': seeking into an unbuffered range delays 'seeked' until data
   * arrives, and meanwhile the stall would be handled as buffering at the old position (seeking the video back).
   */
  private onSeeking(): void {
    const internal = this.consume('seek')
    const s = this.sample
    const predicted = s.paused
      ? s.time
      : s.time + ((Date.now() - s.at) / 1000) * s.rate
    const jump = Math.abs(this.video.currentTime - predicted)
    this.inSeek = true
    // Time does not advance while seeking: chained seeks (scrubbing) compare against this position.
    this.sample = {
      time: this.video.currentTime,
      at: Date.now(),
      paused: true,
      rate: this.video.playbackRate,
    }
    if (internal || jump < MIN_USER_SEEK)
      return this.sendReport()
    this.emit('seek')
  }

  private onSeeked(): void {
    this.inSeek = false
    this.takeSample()
    this.sendReport()
  }

  private onRateChange(): void {
    const rate = this.video.playbackRate
    const now = Date.now()
    if (this.expect.rate > now && Math.abs(rate - this.expectedRate) < 1e-3) {
      this.expect.rate = 0
      return this.sendReport()
    }
    if (now - this.lastRateSetAt < EXPECT_MS && Math.abs(rate - this.expectedRate) > 1e-3) {
      // The site reverted our rate change: stop touching playbackRate on this element.
      this.rateLocked = true
      this.expect.rate = 0
      return this.sendReport()
    }
    this.expectedRate = rate
    this.baseRate = rate
    this.emit('rate')
  }
}
