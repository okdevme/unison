import type { Resume } from './reload'
import type { ApplyCommand, PlaybackReport, UserEvent, UserEventKind } from '@/core/types'
import { AD_MAX_DURATION, matchesDuration } from '@/core/sync/candidates'
import { PlaybackClock } from '@/core/timing/playback-clock'
import { HiddenTab } from './hidden-tab'
import { HoldPoint } from './hold'
import { Interruptions, inUnisonPlayer } from './interruptions'
import { Media } from './media'
import { Navigation } from './navigation'
import { RateControl } from './rate-control'
import { loadAgain, loadFirst, redirect } from './reload'
import { START_UP_QUIET_MS, StartUp } from './start-up'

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
/** A paused video this close to where Unison wants it is there, s. */
const PUT_BACK_MIN = 0.1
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
/** A press this long after an ad was last seen is no longer about the ad (skipping it), ms. */
const AD_PRESS_MS = 500
/** A play through a page's player that hasn't started the element by then may have been refused, ms. */
const BLOCKED_CHECK_MS = 1500
/** Players put back their own play state right after they have reached a position, ms. */
const RESTORE_MS = 800
/** How long a page's player may take to tell where it moves the content, ms. */
const PAGE_MOVE_MS = 1500
/** A seek of Unison's under way that lands this close to a new command's target is not made again, s. */
const RESEEK_MARGIN = 1

export interface ControllerHost {
  report: (report: PlaybackReport) => void
  event: (event: UserEvent, report: PlaybackReport) => void
  /** The element plays something else now (the next episode): the binding is over. */
  changed: () => void
  /** The page's address changed, but it still shows the same video. */
  stayed: () => void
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
  private expect = { play: 0, pause: 0, seek: 0 }
  private readonly rate: RateControl
  private readonly hold: HoldPoint
  /** Between 'seeking' and 'seeked'; timeupdate fires in between with the new position. */
  private inSeek = false
  /** Where the element's seek handled last ('seeking') goes; null once it is there. */
  private seekingTo: number | null = null
  private waiting = false
  private blocked = false
  private awaitingStart = false
  /** The element met encrypted media. */
  private encrypted = false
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
  /** See `PlaybackReport.resumes`. */
  private resumes = false
  /** When the element last began to play. */
  private playedAt = 0
  /** When the video was paused on purpose, by Unison or by a press in the page; null while it is meant to play. */
  private stoppedAt: number | null = null
  /** The video has played since it was bound, not only ads. */
  private started = false
  private readonly navigation: Navigation
  private readonly tab: HiddenTab
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  /** The element dropped its media: what it loads next may be another video. */
  private reloaded = false
  /**
   * The element loads its video again for Unison (`reload`): where it is meant to be once it has, as of `at`, which
   * commands meanwhile move.
   */
  private reloading: Resume | null = null
  private readonly startUp: StartUp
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

  /** The page has the video start over at its end (`loop`), as embedded players do. */
  private readonly loops: boolean
  private expectedDuration: number
  private readonly clock = new PlaybackClock()
  private readonly abort = new AbortController()

  constructor(
    readonly video: HTMLVideoElement,
    private host: ControllerHost,
  ) {
    this.media = Media.of(video, true)
    this.interruptions = new Interruptions(this.media)
    this.rate = new RateControl(video)
    this.hold = new HoldPoint(this.media, () => this.playsOn(), () => this.pauseAtHold())
    this.navigation = new Navigation(video, {
      left: () => host.changed(),
      stayed: () => host.stayed(),
      interrupted: () => this.interrupted(),
    })
    const { ad } = this.interruptions
    this.started = !video.paused && !ad
    // A video bound during its ad waits below it to play. One that hasn't played yet may be started by its page, which
    // may show an ad first.
    if (video.paused && video.played.length && !(ad && this.interruptions.playing))
      this.stoppedAt = Date.now()
    this.startUp = new StartUp(video, !this.media.adapter)
    const duration = this.media.duration
    this.expectedDuration = Number.isFinite(duration)
      ? duration
      : 0
    // Where it is, also if the page is just seeking it: nothing moved it since.
    this.sample = {
      time: this.media.time,
      at: Date.now(),
      paused: video.paused || this.media.seeking,
      rate: video.playbackRate,
    }
    // The timeline ends there: going on at the start would take everyone along.
    this.loops = video.loop
    video.loop = false
    const signal = this.abort.signal
    this.tab = new HiddenTab(video, () => {
      this.expect.pause = Date.now() + EXPECT_MS
      this.play()
    }, signal)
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
      this.hold.check()
      if (Date.now() - this.lastReportAt >= REPORT_INTERVAL_MS)
        this.sendReport()
    })
    on('emptied', () => {
      // Loading the same video again is no other video.
      if (!this.reloading) {
        this.reloaded = true
        this.navigation.onDropped()
      }
      this.sendReport()
    })
    on('loadstart', () => {
      if (!this.reloading)
        this.navigation.onLoading()
    })
    for (const type of [
      'canplay',
      'canplaythrough',
      'durationchange',
      'ended',
      'loadedmetadata',
    ]) {
      on(type, () => {
        if (type === 'loadedmetadata') {
          this.navigation.onLoaded()
          this.startUp.onLoaded()
          if (this.startUp.loading)
            this.startSettling(this.startUp.wanted!.paused, true)
        }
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
        this.pressed()
    }
    for (const type of ['pointerdown', 'keydown', 'touchstart'])
      window.addEventListener(type, press, { capture: true, passive: true, signal })
    // Its picture, its length and its place are wanted before it is ever played.
    void loadFirst(video, signal)
  }

  dispose(): void {
    this.abort.abort()
    if (this.loops)
      this.video.loop = true
    this.endSettling()
    this.hold.clear()
    this.rate.dispose()
    this.navigation.dispose()
  }

  /** The page's address changed without loading the page anew: `away` from the video's, or back to it. */
  navigated(away: boolean): void {
    this.navigation.navigated(away)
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
      resumes: this.resumes,
      strayed: this.startUp.moved,
      blocked: this.blocked,
      ended: v.ended,
      rateLocked: this.rate.locked,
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
      this.hold.at = cmd.holdAt
    if (this.reloading) {
      // Applied once it has loaded.
      if (cmd.baseRate !== undefined)
        this.rate.base = cmd.baseRate
      if (cmd.paused !== undefined && this.settling)
        this.settling.paused = cmd.paused
      return redirect(this.reloading, cmd)
    }
    if (this.interrupted())
      return
    const now = Date.now()
    this.startUp.onCommand(cmd)
    if (cmd.baseRate !== undefined)
      this.rate.base = cmd.baseRate
    if (cmd.rate !== undefined)
      this.rate.command(cmd.rate, cmd.rateFor)
    if (cmd.paused !== undefined) {
      this.stoppedAt = cmd.paused
        ? now
        : null
      // Started by Unison, which needs not be told.
      this.started ||= !cmd.paused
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
      this.startUp.moved = false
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
    this.hold.check()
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
    const loaded = await loadAgain(v, change, this.abort.signal)
    const r = this.reloading
    this.reloading = null
    if (this.abort.signal.aborted)
      return loaded
    this.rate.set(r.rate)
    this.apply({
      // It wasn't going on meanwhile if the browser doesn't let it play.
      at: this.blocked
        ? Date.now()
        : r.at,
      time: r.time,
      paused: r.paused,
      seekThreshold: 0,
    })
    this.sendReport()
    return loaded
  }

  /** The user pressed something in the page. */
  private pressed(): void {
    this.lastPressAt = Date.now()
    this.startUp.end()
  }

  /**
   * The player put the video elsewhere on its own (`StartUp`): back to where Unison wants it. Returns whether it has to
   * be moved. While it plays, the engine sees to that, which knows where the others are by now.
   */
  private putBack(): boolean {
    const { wanted, moved } = this.startUp
    if (!moved || !wanted?.paused)
      return false
    if (Math.abs(this.media.time - wanted.time) <= PUT_BACK_MIN) {
      this.startUp.moved = false
      return false
    }
    this.apply({ ...wanted, seekThreshold: PUT_BACK_MIN })
    return true
  }

  private playsOn(): boolean {
    const v = this.video
    return !this.abort.signal.aborted && !v.paused && !v.seeking && !this.media.seeking
      && !this.intendedPaused() && !this.interrupted()
  }

  /** Pauses at the hold point: a pause of Unison's, which the player settles in. */
  private pauseAtHold(): void {
    this.stoppedAt = Date.now()
    this.expect.pause = Date.now() + EXPECT_MS
    this.awaitingStart = false
    this.media.pause()
    this.startSettling(true, true)
  }

  /** Play or pause like a click on the video: not expected, so it is reported as a user action. */
  toggle(): void {
    if (this.interrupted())
      return
    this.pressed()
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
    if (this.pageSeeked() || this.startedAfterAd())
      return
    this.lastReportAt = Date.now()
    this.host.report(this.snapshot())
  }

  // ------------------------------------------------------------------ events

  private interrupted(): boolean {
    const interrupted = this.interruptions.interrupted(this.expectedDuration)
    if (!interrupted) {
      this.resumes = false
      return false
    }
    this.interruptedAt = Date.now()
    // Not an ad that came up because the video was paused, unless the user pressed something since.
    this.resumes ||= this.interruptions.playing && (this.stoppedAt === null || this.lastPressAt > this.stoppedAt)
    return true
  }

  /** The player plays or pauses the content itself as an ad ends. */
  private afterAd(): boolean {
    return !this.interrupted() && Date.now() - this.interruptedAt < AFTER_AD_MS
      && this.lastPressAt < this.interruptedAt + AD_PRESS_MS
  }

  /** The video, started behind an ad, plays for the first time: the user's start, told now. */
  private startedAfterAd(): boolean {
    const v = this.video
    if (this.started || v.paused || v.readyState < 3 || this.interrupted())
      return false
    this.started = true
    if (!this.interruptedAt)
      return false
    this.emit('started')
    return true
  }

  private intendedPaused(): boolean {
    return this.settling?.paused ?? this.video.paused
  }

  private play(): void {
    this.expect.play = Date.now() + EXPECT_MS
    this.tab.onCommand()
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
          // It stays paused: told at once, and the click that plays it is the user's.
          this.endSettling()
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
    if (this.abort.signal.aborted)
      return
    // The engine learns from the report that the video is meant to go on after its ad.
    if (this.interrupted())
      return this.sendReport()
    if (kind === 'started')
      this.started = true
    const report = this.snapshot()
    this.host.event({
      kind,
      at: report.at,
      time: report.time,
      rate: report.rate,
      byTab: (kind === 'play' || kind === 'pause') && this.tab.causes(kind, this.lastPressAt),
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
    const time = this.media.time
    // Without any 'seeking': VK's video is at the start once it was paused during its first seek.
    if (this.startUp.active && this.jumped(time))
      this.startUp.moved = true
    this.sample = {
      time,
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
    const startUp = !paused && this.startUp.active
    if (!pressed && (own || echo || startUp)) {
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
    if (now - s.lastEventAt < (this.startUp.loading ? START_UP_QUIET_MS : QUIET_MS))
      return this.scheduleSettling()
    const startUp = this.startUp.active
    this.startUp.loading = false
    if (startUp && this.putBack())
      return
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
    // Not one cut short already (`kick`).
    if (!this.video.paused) {
      this.playedAt = Date.now()
      this.stoppedAt = null
    }
    this.pageSeeked()
    if (!this.video.paused && this.startUp.active && this.startUp.wanted!.paused) {
      // Playing takes it elsewhere as well.
      this.startUp.moved = true
      if (!this.settling)
        this.startSettling(true, true)
    }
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
    this.hold.check()
  }

  private onPause(): void {
    this.waiting = false
    this.awaitingStart = false
    this.pageSeeked()
    // A 'pause' comes from playing: that is the state to settle in, unless one was already being settled in.
    const wasPaused = this.settling?.paused ?? false
    const pressed = Date.now() - this.lastPressAt < PRESS_MS
    // Not for the press that played it, which its ad follows at once.
    if (pressed && this.lastPressAt > this.playedAt)
      this.stoppedAt = Date.now()
    const ours = this.consume('pause') || this.settlingEvent(true) || this.afterAd()
    this.takeSample()
    if (ours || this.video.ended)
      return this.sendReport()
    // Players pause the element when they start a seek of their own, before it seeks (Netflix), and while they wait
    // for data (Prime Video): part of the seek or of the buffering, unless the user just pressed something.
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

  /** Whether the content is at `time` by more than playing, or waiting for data. */
  private jumped(time: number): boolean {
    const { time: before } = this.sample
    const now = this.predicted()
    return time < Math.min(before, now) - MIN_USER_SEEK || time > Math.max(before, now) + MIN_USER_SEEK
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
    const startUp = !internal && jump >= MIN_USER_SEEK && this.startUp.active
    if (startUp) {
      this.startUp.moved = true
      if (!this.settling)
        this.startSettling(this.startUp.wanted!.paused, true)
    }
    const settling = this.settling
    if (internal || jump < MIN_USER_SEEK || startUp) {
      if (settling) {
        settling.lastEventAt = Date.now()
        settling.ownSeek ||= !internal
      }
      return this.sendReport()
    }
    // The player settles at the new position, in the play state it had.
    this.startUp.moved = false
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
    this.hold.check()
  }

  private onRateChange(): void {
    // Loading again puts the default rate back: the rate is set again once loaded.
    if (this.reloading)
      return
    this.hold.check()
    if (!this.rate.changed())
      return this.sendReport()
    this.emit('rate')
  }
}
