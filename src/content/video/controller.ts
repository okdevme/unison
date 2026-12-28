import type { ApplyCommand, PlaybackReport, UserEvent, UserEventKind } from '@/core/types'
import { ticks } from '@/content/ticks'
import { matchesDuration } from '@/core/sync/candidates'
import { PlaybackClock } from '@/core/timing/playback-clock'
import { Interruptions, inUnisonPlayer } from './interruptions'
import { Media } from './media'

/** How long an expected media event caused by Unison is waited for, ms. */
const EXPECT_MS = 2000
/** Seeks smaller than this compared to natural progression are ignored (player gap nudges), s. */
const MIN_USER_SEEK = 0.5
/** The same for seeks told by a page's player, whose clock may lag its element's by a timer's tick, s. */
const MIN_PAGE_SEEK = 1.5
const REPORT_INTERVAL_MS = 500
/** A player is settled once it has had its data and done nothing for this long, ms. */
const QUIET_MS = 600
const SETTLE_CHECK_MS = 200
/** Players stop settling after this, whatever they do, ms. */
const MAX_SETTLE_MS = 20_000
/** A seek that has loaded nothing for this long is kicked, ms. */
const STUCK_MS = 800
const KICK_AGAIN_MS = 3000
const MAX_KICKS = 3
/** How often the commanded play state is applied again to a player that undid it. */
const MAX_REASSERTS = 2
/**
 * Players undo a play or pause command at once (Prime Video, within tens of ms): until this, a play or pause of a player
 * seen acting on its own is its own, ms.
 */
const COMMAND_ECHO_MS = 150
/** A play or pause this soon after a key or pointer press in the page is the user's, ms. */
const PRESS_MS = 1000
/** Players start or stop the content on their own when an ad ends: until this after it, that is theirs, ms. */
const AFTER_AD_MS = 5000
/** A play through a page's player that hasn't started the element by then may have been refused, ms. */
const BLOCKED_CHECK_MS = 1500
/** Players put back their own play state right after they have reached a position, ms. */
const RESTORE_MS = 800
/** Content loaded into the element shorter than this, with a duration of its own, is taken for an ad, s. */
const AD_MAX_DURATION = 180
/** How long a page's player may take to tell where it moves the content, ms. */
const PAGE_MOVE_MS = 1500
/** A seek of Unison's under way that lands this close to a new command's target is not made again, s. */
const RESEEK_MARGIN = 1
/** How often a rate held for a time (`ApplyCommand.rateFor`) checks whether that time is over, ms. */
const RATE_FOR_TICK_MS = 10
/** How long the element may take to load its video again (`reload`), ms. */
const RELOAD_MS = 10_000

export interface ControllerHost {
  report: (report: PlaybackReport) => void
  event: (event: UserEvent, report: PlaybackReport) => void
  /** The element plays something else now (the next episode): the binding is over. */
  changed: () => void
}

/**
 * After a seek, and after a command of Unison's, players (Prime Video) pause the element on their own while they
 * fetch the new position and play it again afterwards, or put back the play state they had before a command. None of
 * that is the user's: while the player settles, the video is reported in the state it is meant to end in, plays and
 * pauses toward it are the player's, and those against it too while the element is busy (seeking, loading) or, after a
 * command, at once (an echo) or right after it reached a position it seeked itself (players handling positions on their own put back
 * their own state then). Once the
 * player is done, a command's state is applied again if the player undid it; a user's seek leaves the outcome to the
 * page, reported as the user's if it differs. A key or pointer press in the page ends it: the user takes over.
 */
interface Settling {
  paused: boolean
  /** Started by a command, whose state is enforced. */
  ours: boolean
  since: number
  /** When the last command was applied. */
  commandAt: number
  /** Last play, pause or seek during the settling. */
  lastEventAt: number
  /** When the element last reached a position during the settling. */
  seekedAt: number
  /** The player seeked on its own: it handles positions itself, and puts back its state afterwards. */
  ownSeek: boolean
  kicks: number
  lastKickAt: number
  reasserts: number
}

/** Drives one bound video element: reports its state, applies commands, tells user actions apart. */
export class VideoController {
  readonly media: Media
  private readonly interruptions: Interruptions
  private expect = { play: 0, pause: 0, seek: 0, rate: 0 }
  private expectedRate = 1
  private baseRate: number | null = null
  /** Between 'seeking' and 'seeked'; timeupdate fires in between with the new position. */
  private inSeek = false
  /** Where the element's seek handled last ('seeking') goes; null once it is there. */
  private seekingTo: number | null = null
  private waiting = false
  private blocked = false
  private awaitingStart = false
  private rateLocked = false
  /** The element met encrypted media. */
  private encrypted = false
  private lastRateSetAt = 0
  private lastReportAt = 0
  /** Last key or pointer press of the user in the page. */
  private lastPressAt = 0
  private settling: Settling | null = null
  /**
   * The player was seen playing or pausing its element on its own (while seeking, or undoing a command): only such a
   * player's play or pause right after a command is taken for its undoing it. Elements alone never do that.
   */
  private selfWilled = false
  /** When the video was last seen interrupted (an ad). */
  private interruptedAt = 0
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  /** The element dropped its media: what it loads next may be another video. */
  private reloaded = false
  /** Where the video is paused before it reaches its end (`ApplyCommand.holdAt`). */
  private holdAt: number | null = null
  private holdTimer: ReturnType<typeof setTimeout> | null = null
  /** A rate held for a time (`ApplyCommand.rateFor`). */
  private rateFor: { stop: () => void } | null = null
  /**
   * The element loads its video again for Unison (`reload`): where it is meant to be once it has, as of `at`, which
   * commands meanwhile move.
   */
  private reloading: { time: number, at: number, paused: boolean, rate: number } | null = null
  private sample = {
    time: 0,
    at: 0,
    paused: true,
    rate: 1,
  }

  /** The sample before the last seek of Unison's. */
  private seekedFrom: VideoController['sample'] | null = null
  /** Where the last seek of Unison's went, when, and whether the video was to play on from there. */
  private seekTarget = 0
  private seekAt = 0
  private seekPlaying = false

  private expectedDuration: number
  private readonly clock = new PlaybackClock()
  private readonly abort = new AbortController()

  constructor(
    readonly video: HTMLVideoElement,
    private host: ControllerHost,
  ) {
    this.media = Media.of(video, true)
    this.interruptions = new Interruptions(this.media)
    const duration = this.media.duration
    this.expectedDuration = Number.isFinite(duration)
      ? duration
      : 0
    this.takeSample()
    const signal = this.abort.signal
    const on = (type: string, fn: () => void) => video.addEventListener(type, fn, { signal })
    on('play', () => this.onPlay())
    on('playing', () => this.onPlaying())
    on('pause', () => this.onPause())
    on('seeking', () => this.onSeeking())
    on('seeked', () => this.onSeeked())
    on('ratechange', () => this.onRateChange())
    on('volumechange', () => this.sendReport())
    // Also where they are over by the next report.
    for (const type of ['pause', 'seeking', 'waiting'])
      on(type, () => this.clock.reset())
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
      // Loading again starts the element over at 0: not where the video is.
      if (this.reloading)
        return
      if (this.pageSeeked())
        return
      if (!this.inSeek)
        this.takeSample()
      this.checkHold()
      if (Date.now() - this.lastReportAt >= REPORT_INTERVAL_MS)
        this.sendReport()
    })
    on('emptied', () => {
      // Loading the same video again is no other video.
      if (!this.reloading)
        this.reloaded = true
      this.sendReport()
    })
    for (const type of [
      'canplay',
      'canplaythrough',
      'durationchange',
      'ended',
      'loadedmetadata',
    ]) {
      on(type, () => {
        if (type === 'durationchange' || type === 'loadedmetadata')
          this.learnDuration()
        if (this.settling)
          this.checkSettling()
        this.sendReport()
      })
    }
    // What the user does in the page: the player's own play and pause follow it. Not in the Unison Player shown in
    // the page, whose actions come back as commands.
    const press = (event: Event) => {
      if (event.isTrusted && !event.composedPath().some(node => node instanceof Node && inUnisonPlayer(node)))
        this.lastPressAt = Date.now()
    }
    for (const type of ['pointerdown', 'keydown', 'touchstart'])
      window.addEventListener(type, press, { capture: true, passive: true, signal })
  }

  dispose(): void {
    this.abort.abort()
    this.endRateFor()
    this.endSettling()
    this.clearHoldTimer()
    if (!this.rateLocked && this.baseRate !== null && Math.abs(this.video.playbackRate - this.baseRate) > 1e-3) {
      // Drop drift correction, keep the base rate.
      this.video.playbackRate = this.baseRate
    }
  }

  snapshot(): PlaybackReport {
    const v = this.video
    const media = this.media
    // Loading again, the element knows nothing of its video yet: it is still where it was, waiting for data.
    const reloading = this.reloading
    const duration = reloading
      ? this.expectedDuration
      : media.duration
    const seeking = media.seeking
    // While the player settles, its own pauses don't count: the video is where it is meant to be, waiting for data.
    const paused = this.settling?.paused ?? v.paused
    const waiting = !paused && !this.pageMoving() && (this.waiting || v.readyState < 3 || (!!this.settling && seeking))
    const at = Date.now()
    let time = reloading?.time ?? media.time
    if (reloading || v.paused || seeking || waiting)
      this.clock.reset()
    else
      time = this.clock.read(time, at, v.playbackRate)
    return {
      at,
      time,
      paused,
      rate: v.playbackRate,
      readyState: v.readyState,
      seeking,
      waiting,
      duration: Number.isFinite(duration)
        ? duration
        : duration === Infinity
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

  /**
   * The page's player moves the content on its own, and tells where to only after a moment (Hulu, some 0.4 s): no stall
   * at the old position, which would hold everyone there.
   */
  private pageMoving(): boolean {
    const s = this.settling
    return !!s && !s.ours && this.media.tellsContent && Date.now() - s.since < PAGE_MOVE_MS
  }

  /** The background asks how the video is. */
  poll(): PlaybackReport {
    // Paused, a page's player may move the content with no event of its element's at all.
    this.pageSeeked()
    return this.snapshot()
  }

  apply(cmd: ApplyCommand): void {
    const v = this.video
    if (cmd.holdAt !== undefined)
      this.holdAt = cmd.holdAt
    if (this.reloading)
      return this.applyOnceLoaded(cmd)
    if (this.interrupted())
      return
    const now = Date.now()
    if (cmd.baseRate !== undefined)
      this.baseRate = cmd.baseRate

    if (cmd.rate !== undefined) {
      // A new rate replaces a timed one.
      this.endRateFor()
      this.setRate(cmd.rate)
      if (cmd.rateFor !== undefined && cmd.rateFor > 0 && !this.rateLocked)
        this.startRateFor(now + cmd.rateFor)
    }

    let acted = false
    // Paused first: players resume a seek made while playing once they have the position (Hulu).
    if (cmd.paused === true && !v.paused) {
      this.expect.pause = now + EXPECT_MS
      this.awaitingStart = false
      this.media.pause()
      acted = true
    }
    if (cmd.time !== undefined) {
      const rate = cmd.rate ?? v.playbackRate
      let target = cmd.paused === false
        ? cmd.time + ((now - cmd.at) / 1000) * rate
        : cmd.time
      const duration = this.media.duration
      if (Number.isFinite(duration))
        target = Math.min(target, Math.max(0, duration - 0.05))
      target = Math.max(0, target)
      // A seek of Unison's still under way lands about there already: seeking again would start it over (players
      // taking seconds to seek, Hulu, then never get there).
      const pending = this.expect.seek > now && this.media.seeking
      const landing = this.seekTarget + (this.seekPlaying
        ? ((now - this.seekAt) / 1000) * rate
        : 0)
      if (pending && Math.abs(landing - target) < RESEEK_MARGIN) {
        // Still waited for.
        this.expect.seek = now + EXPECT_MS
      }
      else if (Math.abs(this.media.time - target) > (cmd.seekThreshold ?? 0.1)) {
        // Where it was: a page's player may still tell that a moment longer (`pageSeeked`). Still the place before
        // the first of seeks made one after another.
        if (!(this.expect.seek > now))
          this.seekedFrom = { ...this.sample }
        this.expect.seek = now + EXPECT_MS
        this.media.seek(target)
        this.seekTarget = target
        this.seekAt = now
        this.seekPlaying = cmd.paused === false
        // There from now on, as far as user seeks are concerned (`pageSeeked`).
        this.sample = {
          time: target,
          at: now,
          paused: true,
          rate: v.playbackRate,
        }
        acted = true
      }
    }

    const paused = cmd.paused ?? this.intendedPaused()
    if (cmd.paused === false && v.paused) {
      this.play()
      acted = true
    }
    if (acted)
      this.startSettling(paused, true)
    else if (this.settling?.ours && cmd.paused !== undefined)
      this.settling.paused = cmd.paused
    this.checkHold()
  }

  /** A command while the element loads its video again: applied once it has. */
  private applyOnceLoaded(cmd: ApplyCommand): void {
    const r = this.reloading!
    const now = Date.now()
    if (cmd.baseRate !== undefined)
      this.baseRate = cmd.baseRate
    if (cmd.rate !== undefined)
      r.rate = cmd.rate
    if (cmd.time !== undefined) {
      r.time = cmd.time
      r.at = cmd.at
    }
    else if (!r.paused) {
      r.time += ((now - r.at) / 1000) * r.rate
      r.at = now
    }
    if (cmd.paused !== undefined) {
      r.paused = cmd.paused
      if (this.settling)
        this.settling.paused = cmd.paused
    }
  }

  /**
   * Loads the element's video again after `change` (its CORS mode, say), and brings it back to where it was, in the
   * state it was in: all of it Unison's own doing, not the user's, nor the next video. Resolves to whether the element
   * loaded it.
   */
  async reload(change: (video: HTMLVideoElement) => void): Promise<boolean> {
    const v = this.video
    if (this.abort.signal.aborted)
      return false
    const now = Date.now()
    this.reloading = {
      time: this.media.time,
      at: now,
      paused: this.intendedPaused(),
      rate: v.playbackRate,
    }
    this.expect.pause = now + EXPECT_MS
    this.startSettling(this.reloading.paused, true)
    const preload = v.getAttribute('preload')
    change(v)
    // Loaded whether it plays or not: a paused video would show no picture of `preload="none"`.
    v.preload = 'auto'
    v.load()
    const loaded = await new Promise<boolean>((resolve) => {
      const done = new AbortController()
      const signal = AbortSignal.any([
        done.signal,
        this.abort.signal,
        AbortSignal.timeout(RELOAD_MS),
      ])
      const finish = (ok: boolean) => {
        resolve(ok)
        done.abort()
      }
      v.addEventListener('loadedmetadata', () => finish(true), { signal })
      v.addEventListener('error', () => finish(false), { signal })
      signal.addEventListener('abort', () => finish(false))
    })
    if (preload === null)
      v.removeAttribute('preload')
    else v.setAttribute('preload', preload)
    const r = this.reloading
    this.reloading = null
    if (this.abort.signal.aborted)
      return loaded
    this.setRate(r.rate)
    this.apply({
      at: r.at,
      time: r.time,
      paused: r.paused,
      seekThreshold: 0,
    })
    this.sendReport()
    return loaded
  }

  private setRate(rate: number): void {
    const v = this.video
    if (!this.rateLocked && Math.abs(v.playbackRate - rate) > 1e-3) {
      const now = Date.now()
      this.expect.rate = now + EXPECT_MS
      this.expectedRate = rate
      this.lastRateSetAt = now
      v.playbackRate = rate
    }
    else {
      this.expectedRate = rate
    }
  }

  // ---------------------------------------------------------------- rate for

  /**
   * Goes back to the base rate at `until` (`ApplyCommand.rateFor`). Ticks keep time in hidden tabs too, whose own
   * timers fire once a second, which would carry the video too far.
   */
  private startRateFor(until: number): void {
    this.rateFor = ticks(RATE_FOR_TICK_MS, () => {
      if (Date.now() < until)
        return
      this.endRateFor()
      this.setRate(this.baseRate ?? 1)
    })
  }

  /** Stops waiting to go back to the base rate, keeping the rate as it is. */
  private endRateFor(): void {
    this.rateFor?.stop()
    this.rateFor = null
  }

  // -------------------------------------------------------------------- hold

  private clearHoldTimer(): void {
    if (this.holdTimer !== null)
      clearTimeout(this.holdTimer)
    this.holdTimer = null
  }

  /**
   * Pauses a playing video at its hold point, before it reaches its end: players close, or go on to the next episode,
   * once their video ended. Timed to the point, and checked on each 'timeupdate' too, as hidden tabs' timers may run
   * late. A pause of Unison's, which the player settles in.
   */
  private checkHold(): void {
    this.clearHoldTimer()
    const at = this.holdAt
    const v = this.video
    if (at === null || this.abort.signal.aborted || v.paused || v.seeking || this.media.seeking
      || this.intendedPaused() || this.interrupted()) {
      return
    }
    const remaining = at - this.media.time
    if (remaining > 0) {
      const rate = Math.max(0.1, v.playbackRate)
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null
        this.checkHold()
      }, (remaining / rate) * 1000)
      return
    }
    this.expect.pause = Date.now() + EXPECT_MS
    this.awaitingStart = false
    this.media.pause()
    this.startSettling(true, true)
  }

  /** Play or pause like a click on the video: not expected, so it is reported as a user action. */
  toggle(): void {
    if (this.interrupted())
      return
    this.lastPressAt = Date.now()
    if (this.intendedPaused())
      this.media.play().catch(() => {})
    else this.media.pause()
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
    if (this.abort.signal.aborted)
      return
    if (this.pageSeeked())
      return
    this.lastReportAt = Date.now()
    this.host.report(this.snapshot())
  }

  // ------------------------------------------------------------------ events

  private interrupted(): boolean {
    const interrupted = this.interruptions.interrupted(this.expectedDuration)
    if (interrupted)
      this.interruptedAt = Date.now()
    return interrupted
  }

  /** The player plays or pauses the content itself as an ad ends. */
  private afterAd(): boolean {
    return !this.interrupted() && Date.now() - this.interruptedAt < AFTER_AD_MS
  }

  private intendedPaused(): boolean {
    return this.settling?.paused ?? this.video.paused
  }

  private play(): void {
    this.expect.play = Date.now() + EXPECT_MS
    if (this.media.adapter)
      setTimeout(() => this.checkBlocked(), BLOCKED_CHECK_MS)
    this.media.play().then(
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

  /**
   * A page's player plays its element itself, which tells nothing of a refusal: an element still paused a while later
   * in a page that never had a gesture was refused by the autoplay policy.
   */
  private checkBlocked(): void {
    const v = this.video
    const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive
    if (this.abort.signal.aborted || !v.paused || this.intendedPaused() || active !== false || v.readyState < 2
      || this.busy() || this.interrupted()) {
      return
    }
    this.blocked = true
    this.expect.play = 0
    this.sendReport()
  }

  private learnDuration(): void {
    const d = this.media.duration
    if (!Number.isFinite(d) || d <= 0)
      return
    if (this.reloaded) {
      this.reloaded = false
      // The element loaded something new: the same video again, an ad, or the next one.
      if (this.expectedDuration > 0 && !matchesDuration(d, this.expectedDuration)) {
        const ad = this.interruptions.ad || (d < this.expectedDuration && d <= AD_MAX_DURATION)
        if (!ad) {
          this.host.changed()
          return
        }
      }
    }
    if (this.interrupted())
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
    if (this.abort.signal.aborted || this.interrupted())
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
    // A seek whose 'seeking' is yet to come is to be told from where the video was, as it was: players pause and seek at
    // once (Prime Video, Hulu), and the 'timeupdate' and 'pause' of the pause come first. Also during another seek.
    if (v.seeking && (this.seekingTo === null || Math.abs(v.currentTime - this.seekingTo) > 1e-3)) {
      this.sample = {
        ...this.sample,
        time: this.predicted(),
        at: Date.now(),
      }
      return
    }
    this.sample = {
      time: this.media.time,
      at: Date.now(),
      // The page's player tells where it is going until its element gets there.
      paused: v.paused || this.media.seeking,
      rate: v.playbackRate,
    }
    // Firefox sends 'timeupdate' right after it moved the time on: the best readings.
    if (!this.sample.paused && !this.reloading)
      this.clock.read(this.sample.time, this.sample.at, this.sample.rate)
  }

  // ---------------------------------------------------------------- settling

  private startSettling(paused: boolean, ours: boolean): void {
    const now = Date.now()
    const s = this.settling
    if (s) {
      s.paused = paused
      s.ours = ours
      s.lastEventAt = now
      s.reasserts = 0
      if (ours)
        s.commandAt = now
      // Another seek of the user's: the presses that made it are over.
      else s.since = now
    }
    else {
      this.settling = {
        paused,
        ours,
        since: now,
        commandAt: ours ? now : 0,
        lastEventAt: now,
        seekedAt: 0,
        ownSeek: false,
        kicks: 0,
        lastKickAt: now,
        reasserts: 0,
      }
    }
    this.scheduleSettling()
  }

  private endSettling(): void {
    this.settling = null
    if (this.settleTimer !== null)
      clearTimeout(this.settleTimer)
    this.settleTimer = null
  }

  private scheduleSettling(): void {
    if (this.settleTimer !== null)
      clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      this.checkSettling()
    }, SETTLE_CHECK_MS)
  }

  private busy(): boolean {
    const v = this.video
    return v.seeking || v.readyState < 3 || this.media.seeking
  }

  /**
   * Whether a play or pause (`paused`: what the element is now) belongs to the player's settling rather than to the
   * user. Anything else ends the settling: the user, or the page, took over.
   */
  private settlingEvent(paused: boolean): boolean {
    const s = this.settling
    if (!s)
      return false
    const pressed = this.lastPressAt > s.since
    const restoring = s.ours && s.ownSeek && Date.now() - s.seekedAt < RESTORE_MS
    const echo = this.selfWilled && s.ours && Date.now() - s.commandAt < COMMAND_ECHO_MS
    const own = paused === s.paused || this.busy() || restoring
    if (!pressed && (own || echo)) {
      if (own)
        this.selfWilled = true
      s.lastEventAt = Date.now()
      this.scheduleSettling()
      return true
    }
    this.endSettling()
    return false
  }

  private checkSettling(): void {
    if (!this.settling || this.abort.signal.aborted)
      return
    // A page's player moves the content with no event of its element's (Hulu pauses its element and seeks it
    // elsewhere first): told as soon as it shows, before anything takes the paused video back.
    if (this.pageSeeked())
      return
    const s = this.settling
    if (!s)
      return
    // Settled in once the element has its video again (`reload`).
    if (this.reloading)
      return this.scheduleSettling()
    const v = this.video
    const now = Date.now()
    if (now - s.since > MAX_SETTLE_MS || this.interrupted()) {
      this.endSettling()
      this.sendReport()
      return
    }
    if (this.busy()) {
      // Players that fetch the new position only when the element plays or pauses (Prime Video) never load a seek
      // made while paused: a play and pause that the browser cuts short sets them going, and plays nothing.
      if (!this.media.adapter && v.readyState < 2 && now - s.lastEventAt >= STUCK_MS && s.kicks < MAX_KICKS
        && (s.kicks === 0 || now - s.lastKickAt >= KICK_AGAIN_MS)) {
        s.kicks++
        s.lastKickAt = now
        s.lastEventAt = now
        this.kick()
      }
      return this.scheduleSettling()
    }
    if (now - s.lastEventAt < QUIET_MS)
      return this.scheduleSettling()
    // Refused by the autoplay policy: shown as such, not taken for the page's doing.
    if (v.paused === s.paused || (this.blocked && v.paused)) {
      this.endSettling()
      this.sendReport()
      return
    }
    if (s.ours && s.reasserts < MAX_REASSERTS) {
      this.selfWilled = true
      s.reasserts++
      s.lastEventAt = now
      if (s.paused) {
        this.expect.pause = now + EXPECT_MS
        this.media.pause()
      }
      else {
        this.play()
      }
      return this.scheduleSettling()
    }
    // The page keeps the video as it is now: the user's doing, or the page's.
    this.endSettling()
    if (v.paused) {
      this.emit('pause')
    }
    else {
      this.blocked = false
      this.emit('play')
      this.emit('started')
    }
  }

  private kick(): void {
    const v = this.video
    const now = Date.now()
    this.expect.play = now + EXPECT_MS
    this.expect.pause = now + EXPECT_MS
    if (v.paused) {
      v.play().catch(() => {})
      v.pause()
    }
    else {
      v.pause()
      v.play().catch(() => {})
    }
  }

  // ------------------------------------------------------------------ events

  private onPlay(): void {
    this.waiting = false
    this.pageSeeked()
    if (this.consume('play') || this.settlingEvent(false) || this.afterAd()) {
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
    this.checkHold()
  }

  private onPause(): void {
    this.waiting = false
    this.awaitingStart = false
    this.pageSeeked()
    // A 'pause' comes from playing: that is the state to settle in, unless one was already being settled in.
    const wasPaused = this.settling?.paused ?? false
    const ours = this.consume('pause') || this.settlingEvent(true) || this.afterAd()
    this.takeSample()
    if (ours || this.video.ended)
      return this.sendReport()
    // Players pause the element when they start a seek of their own, before it seeks (Netflix), and while they wait
    // for data (Prime Video): part of the seek or of the buffering, unless the user just pressed something.
    const pressed = Date.now() - this.lastPressAt < PRESS_MS
    if (!this.settling && (this.media.seeking || (this.busy() && !pressed))) {
      this.selfWilled = true
      this.startSettling(wasPaused, false)
      return this.sendReport()
    }
    this.emit('pause')
  }

  /** Where the content would be now, had nothing moved it since the sample `s` (the last one). */
  private predicted(s = this.sample): number {
    return s.paused
      ? s.time
      : s.time + ((Date.now() - s.at) / 1000) * s.rate
  }

  /**
   * A page's player that drives its element itself (an adapter's) moves the content before the element seeks, and
   * pauses the element first (Netflix): the user seeked with the page's controls. Reported then, as the element's own
   * seek, a moment later, starts where the content already is.
   */
  private pageSeeked(): boolean {
    // While the element seeks, the sample is at its target: a jump from there is another seek of the user's.
    if (!this.media.adapter || this.interrupted())
      return false
    const time = this.media.time
    if (Math.abs(time - this.predicted()) < MIN_PAGE_SEEK)
      return false
    // Until a seek of Unison's is done, the page's player may still tell where it was, as it was going on from there or
    // stopped there (Hulu pauses for seeks).
    const from = this.seekedFrom
    if (this.expect.seek > Date.now() && from) {
      const low = Math.min(from.time, this.predicted(from))
      const high = Math.max(from.time, this.predicted(from))
      if (time > low - MIN_PAGE_SEEK && time < high + MIN_PAGE_SEEK)
        return false
    }
    this.startSettling(this.settling?.paused ?? this.sample.paused, false)
    // Time does not advance until the element is there.
    this.sample = {
      time,
      at: Date.now(),
      paused: true,
      rate: this.video.playbackRate,
    }
    this.emit('seek')
    return true
  }

  /**
   * User seeks are reported on 'seeking', not 'seeked': seeking into an unbuffered range delays 'seeked' until data
   * arrives, and meanwhile the stall would be handled as buffering at the old position (seeking the video back).
   */
  private onSeeking(): void {
    // A seek through the page's player is ours until the element is there: the content's position may only be known
    // then (`pageSeeked`).
    // Of the element, only to where Unison sent it: the user may seek elsewhere meanwhile.
    const internal = this.media.adapter
      ? this.expect.seek > Date.now()
      : this.consume('seek') && Math.abs(this.media.time - this.seekTarget) < MIN_USER_SEEK
    const time = this.media.time
    const jump = Math.abs(time - this.predicted())
    this.inSeek = true
    this.seekingTo = this.video.currentTime
    // Time does not advance while seeking: chained seeks (scrubbing) compare against this position.
    this.sample = {
      time,
      at: Date.now(),
      paused: true,
      rate: this.video.playbackRate,
    }
    const settling = this.settling
    if (internal || jump < MIN_USER_SEEK) {
      if (settling) {
        settling.lastEventAt = Date.now()
        settling.ownSeek ||= !internal
      }
      return this.sendReport()
    }
    // The player settles at the new position, in the play state it had.
    this.startSettling(this.intendedPaused(), false)
    this.emit('seek')
  }

  private onSeeked(): void {
    this.inSeek = false
    this.seekingTo = null
    const seeked = this.pageSeeked()
    if (this.media.adapter)
      this.consume('seek')
    if (seeked)
      return
    this.takeSample()
    if (this.settling) {
      // Players play or pause once they have the new position: give them the time to.
      this.settling.lastEventAt = this.settling.seekedAt = Date.now()
      this.checkSettling()
    }
    this.sendReport()
    this.checkHold()
  }

  private onRateChange(): void {
    // Loading again puts the default rate back: the rate is set again once loaded.
    if (this.reloading)
      return
    const rate = this.video.playbackRate
    const now = Date.now()
    this.checkHold()
    // Several commands may change the rate at once: each of their events shows the last rate.
    if (this.expect.rate > now && Math.abs(rate - this.expectedRate) < 1e-3)
      return this.sendReport()
    if (now - this.lastRateSetAt < EXPECT_MS && Math.abs(rate - this.expectedRate) > 1e-3) {
      // The site reverted our rate change: stop touching playbackRate on this element.
      this.rateLocked = true
      this.expect.rate = 0
      return this.sendReport()
    }
    // The user's rate: kept.
    this.endRateFor()
    this.expectedRate = rate
    this.baseRate = rate
    this.emit('rate')
  }
}
