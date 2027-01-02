import type {
  ApplyCommand,
  Clock,
  ParticipantRecord,
  ParticipantStatus,
  Phase,
  PlaybackReport,
  SessionRecord,
  UserEvent,
} from '@/core/types'

export interface EngineIO {
  now: () => number
  /** Send a command to the content script that hosts the participant. */
  apply: (participant: ParticipantRecord, command: ApplyCommand) => void
  /** Persistent session state changed. */
  changed: () => void
}

export const SYNC = {
  /** Drift above which a follower is re-seeked instead of rate-corrected, seconds. */
  hardDrift: 1,
  /** Hard drift for videos whose playback rate cannot be adjusted, seconds. */
  lockedHardDrift: 0.25,
  /** Drift above which rate correction starts, seconds. */
  softDrift: 0.04,
  /** Drift below which rate correction stops, seconds. */
  softRelease: 0.015,
  /** Max relative playback rate correction. */
  maxCorrection: 0.05,
  /** Rate correction per second of drift. */
  correctionGain: 0.5,
  /** Time after a command during which drift is not corrected, ms. */
  settleMs: 1200,
  /** Relative playback rate change that carries a playing follower to an edited offset, instead of a seek. */
  chaseStrength: 0.25,
  /** Offset edits moving a follower further than this seek instead, seconds. */
  chaseMax: 1,
  /** Time after the rate change for an offset edit ended during which drift is not corrected, ms. */
  chaseSettleMs: 700,
  /** How long a video may wait for data before others are paused, ms. */
  stallGraceMs: 400,
  /** Tolerance for a paused video to count as positioned during the buffering barrier, seconds. */
  barrierTolerance: 0.35,
  /** The same for a video sent there already, which may land beside it, seconds. */
  barrierLanding: 1,
  /** How long a video may stay paused while the timeline plays before it is resumed, ms. */
  mismatchGraceMs: 700,
  /** Minimal delay between repeated corrective commands to the same video, ms. */
  resendMs: 1500,
  /** Interruptions longer than this stop holding back the other videos, ms. */
  maxInterruptionMs: 180_000,
  /** No report for this long marks a participant disconnected, ms. */
  staleMs: 10_000,
  /** Videos the timeline jumped past are held this close to their end, seconds. */
  endMargin: 0.25,
  /**
   * Videos ending before the timeline does are paused this long before their end, never reaching it: streaming
   * services' players close or go on to the next episode once their video ends. Seconds.
   */
  holdMargin: 0.5,
}

interface Runtime {
  connected: boolean
  last: PlaybackReport | null
  lastCommandAt: number
  settleUntil: number
  correction: number
  stallSince: number | null
  /** Since when a video is paused although the timeline plays. */
  mismatchSince: number | null
  /** Paused by Unison because the timeline is outside of the video. */
  held: boolean
  interruptedSince: number | null
  /** `PlaybackReport.resumes` of the current interruption. */
  resumes: boolean
  /** Connected during an ad: it is still to be sent where the others are. */
  joining: boolean
  /** Told where to be since it was connected. */
  placed: boolean
  /** When it was last played again as its page or browser had paused it because of its tab. */
  replayedAt: number
  /** Where the video was last sent, in its own time. */
  sentTime: number | null
  /** The hold point last sent (`ApplyCommand.holdAt`); undefined until one was sent to the connected video. */
  holdAt: number | null | undefined
}

export interface ParticipantSnapshot {
  record: ParticipantRecord
  status: ParticipantStatus
  connected: boolean
  /** Current local media time (extrapolated). */
  time: number | null
  duration: number | null
}

export function emptySession(now: number): SessionRecord {
  return {
    participants: [],
    phase: 'paused',
    clock: { time: 0, wall: now, rate: 1 },
  }
}

function extrapolate(report: PlaybackReport, at: number): number {
  if (report.paused || report.seeking || report.waiting)
    return report.time
  return report.time + ((at - report.at) / 1000) * report.rate
}

export class SyncEngine {
  private runtime = new Map<string, Runtime>()
  /**
   * The timeline plays, but none of the videos that should be playing now can: their tabs reload, or their browser
   * doesn't let them play without a click. It stands still until one does, or what they'd have shown would be skipped.
   */
  private stranded = false

  constructor(
    public session: SessionRecord,
    private io: EngineIO,
  ) {}

  // ---------------------------------------------------------------- queries

  get participants(): readonly ParticipantRecord[] {
    return this.session.participants
  }

  get anchor(): ParticipantRecord | undefined {
    return this.session.participants.find(p => p.role === 'anchor')
  }

  get phase(): Phase {
    return this.session.phase
  }

  get clock(): Clock {
    return this.session.clock
  }

  get(id: string): ParticipantRecord | undefined {
    return this.session.participants.find(p => p.id === id)
  }

  isConnected(id: string): boolean {
    return this.rt(id).connected
  }

  lastReport(id: string): PlaybackReport | null {
    return this.rt(id).last
  }

  /** Playing, but the timeline waits for a video that could play it. */
  get waiting(): boolean {
    return this.stranded && this.session.phase === 'playing'
  }

  /** Timeline position at wall time `at`. */
  timelineAt(at: number): number {
    const { clock, phase } = this.session
    if (phase !== 'playing' || this.stranded)
      return clock.time
    return clock.time + ((at - clock.wall) / 1000) * clock.rate
  }

  /** Local media time participant should have at wall time `at`. */
  targetAt(p: ParticipantRecord, at: number): number | null {
    if (p.offset === null)
      return null
    return this.timelineAt(at) - p.offset
  }

  /** Timeline position at which every video has played to its end, null while any end is unknown. */
  end(): number | null {
    const synced = this.session.participants.filter(p => p.offset !== null)
    if (!synced.length)
      return null
    let end = -Infinity
    for (const p of synced) {
      const duration = this.duration(p)
      if (!(duration > 0 && Number.isFinite(duration)))
        return null
      end = Math.max(end, duration + p.offset!)
    }
    return end
  }

  /** The timeline is past the end of every video. */
  get finished(): boolean {
    const end = this.end()
    return end !== null && this.timelineAt(this.io.now()) >= end
  }

  inRange(p: ParticipantRecord, local: number): boolean {
    if (local < 0)
      return false
    const duration = this.duration(p)
    if (!(duration > 0 && Number.isFinite(duration)))
      return true
    return local < (this.holdPoint(p) ?? duration)
  }

  /**
   * Local time at which a video that ends before the timeline does is held, so that it never ends (and its page's
   * player doesn't close or go on to the next episode). Null for the videos the timeline ends with, and while the
   * video's own end is unknown. Videos whose end is unknown count as longer.
   */
  holdPoint(p: ParticipantRecord): number | null {
    if (p.offset === null)
      return null
    const duration = this.duration(p)
    if (!(duration > 0 && Number.isFinite(duration)))
      return null
    const end = duration + p.offset
    const longer = this.session.participants.some((q) => {
      if (q === p || q.offset === null)
        return false
      const d = this.duration(q)
      return !(d > 0 && Number.isFinite(d)) || d + q.offset > end + 1e-3
    })
    return longer
      ? Math.max(0, duration - SYNC.holdMargin)
      : null
  }

  status(p: ParticipantRecord): ParticipantStatus {
    const r = this.rt(p.id)
    if (!r.connected)
      return 'disconnected'
    if (p.offset === null)
      return 'awaiting-offset'
    if (p.paused)
      return 'paused'
    const last = r.last
    if (last?.interrupted)
      return 'interrupted'
    const now = this.io.now()
    const target = this.targetAt(p, now)!
    if (!this.inRange(p, target)) {
      return target < 0
        ? 'out-of-range'
        : 'finished'
    }
    if (last?.blocked && last.paused && this.session.phase === 'playing')
      return 'blocked'
    if (r.stallSince !== null)
      return 'buffering'
    if (this.session.phase === 'buffering' && last && last.readyState < 3)
      return 'buffering'
    return 'synced'
  }

  snapshot(): ParticipantSnapshot[] {
    const now = this.io.now()
    return this.session.participants.map((record) => {
      const r = this.rt(record.id)
      return {
        record,
        status: this.status(record),
        connected: r.connected,
        time: r.last
          ? extrapolate(r.last, now)
          : null,
        duration: r.last && Number.isFinite(r.last.duration)
          ? r.last.duration
          : null,
      }
    })
  }

  // -------------------------------------------------------------- structure

  /** Start a new session with an anchor. Replaces any existing session. */
  setAnchor(record: Omit<ParticipantRecord, 'role' | 'offset'>, state: Pick<PlaybackReport, 'time' | 'paused'> & Partial<PlaybackReport>): ParticipantRecord {
    const now = this.io.now()
    this.runtime.clear()
    const anchor: ParticipantRecord = { ...record, role: 'anchor', offset: 0 }
    this.session = {
      participants: [anchor],
      // Added during its ad: it plays once that is over.
      phase: state.interrupted && state.resumes
        ? 'buffering'
        : state.paused
          ? 'paused'
          : 'playing',
      clock: { time: state.time, wall: now, rate: 1 },
    }
    this.io.changed()
    return anchor
  }

  addFollower(record: Omit<ParticipantRecord, 'role' | 'offset'>, offset: number | null = null): ParticipantRecord {
    if (!this.anchor)
      throw new Error('Set an anchor video first')
    const follower: ParticipantRecord = {
      ...record,
      role: 'follower',
      offset: offset !== null && Number.isFinite(offset)
        ? offset
        : null,
    }
    this.session.participants.push(follower)
    this.io.changed()
    return follower
  }

  /** Removes a participant. Removing the anchor resets the session. Returns removed records. */
  remove(id: string): ParticipantRecord[] {
    const p = this.get(id)
    if (!p)
      return []
    if (p.role === 'anchor')
      return this.reset()
    this.session.participants = this.session.participants.filter(x => x.id !== id)
    this.runtime.delete(id)
    this.io.changed()
    return [p]
  }

  reset(): ParticipantRecord[] {
    const removed = this.session.participants
    this.session = emptySession(this.io.now())
    this.runtime.clear()
    this.io.changed()
    return removed
  }

  /** Update binding-related fields (tab, frame, element, metadata). */
  update(id: string, patch: Partial<Omit<ParticipantRecord, 'id' | 'role' | 'offset'>>): void {
    const p = this.get(id)
    if (!p)
      return
    Object.assign(p, patch)
    this.io.changed()
  }

  /** Mark a participant connected. By default it is aligned to the timeline right away. */
  connect(id: string, report?: PlaybackReport | null, opts: { align?: boolean } = {}): void {
    const p = this.get(id)
    if (!p)
      return
    const r = this.rt(id)
    r.connected = true
    r.last = report ?? null
    r.stallSince = null
    r.mismatchSince = null
    r.interruptedSince = null
    r.resumes = !!report?.resumes
    r.correction = 1
    r.holdAt = undefined
    r.placed = false
    this.checkStranded()
    r.joining = !!report?.interrupted && opts.align !== false
    if (p.offset !== null && !p.paused && opts.align !== false)
      this.align(p)
  }

  disconnect(id: string): void {
    const r = this.runtime.get(id)
    if (!r)
      return
    r.connected = false
    r.last = null
    r.stallSince = null
    this.checkStranded()
  }

  /**
   * A user's offset edit. A playing follower is carried to its new position by a stronger rate change for as long as
   * it takes (`chase`): seeks there made it buffer at each small step. Further steps seek.
   */
  setOffset(id: string, offset: number): void {
    const p = this.applyOffset(id, offset)
    if (p && !this.chase(p))
      this.align(p)
  }

  /** Sets the offset, returns the participant if it is to be aligned to it. */
  private applyOffset(id: string, offset: number): ParticipantRecord | null {
    const p = this.get(id)
    if (!p || p.role === 'anchor' || !Number.isFinite(offset))
      return null
    p.offset = offset
    this.io.changed()
    return this.rt(id).connected && !p.paused
      ? p
      : null
  }

  /** Brings a playing follower to its target by a timed rate change; false where a seek has to do it. */
  private chase(p: ParticipantRecord): boolean {
    const now = this.io.now()
    const r = this.rt(p.id)
    const last = r.last
    if (this.session.phase !== 'playing' || !last || r.held)
      return false
    if (last.paused || last.seeking || last.waiting || last.rateLocked || last.interrupted || last.blocked)
      return false
    const target = this.targetAt(p, now)
    if (target === null || !this.inRange(p, target))
      return false
    const remaining = target - extrapolate(last, now)
    if (Math.abs(remaining) > SYNC.chaseMax)
      return false
    const rate = this.session.clock.rate
    // The follower gains `rate * chaseStrength` seconds on the timeline each second.
    const ms = (Math.abs(remaining) / (rate * SYNC.chaseStrength)) * 1000
    r.correction = 1
    r.mismatchSince = null
    r.settleUntil = now + ms + SYNC.chaseSettleMs
    this.send(p, {
      at: now,
      rate: rate * (1 + Math.sign(remaining) * SYNC.chaseStrength),
      rateFor: ms,
      holdAt: this.holdPoint(p),
    })
    return true
  }

  /** Detach a follower from the timeline until a new offset is set or captured. */
  clearOffset(id: string): void {
    const p = this.get(id)
    if (!p || p.role === 'anchor' || p.offset === null)
      return
    p.offset = null
    delete p.paused
    const r = this.rt(id)
    const corrected = r.correction !== 1
    r.correction = 1
    r.held = false
    r.stallSince = null
    r.mismatchSince = null
    this.io.changed()
    // A free video plays to its end.
    if ((corrected || r.holdAt != null) && r.connected) {
      this.send(p, {
        at: this.io.now(),
        rate: this.session.clock.rate,
        holdAt: null,
      })
    }
  }

  /**
   * Pause a synced follower apart from the timeline, keeping its offset, or resume it: it joins the timeline at its
   * current position.
   */
  setPaused(id: string, paused: boolean): void {
    const p = this.get(id)
    if (!p || p.role === 'anchor' || p.offset === null || !!p.paused === paused)
      return
    const r = this.rt(id)
    if (!paused) {
      delete p.paused
      this.io.changed()
      if (r.connected)
        this.align(p)
      return
    }
    p.paused = true
    r.correction = 1
    r.held = false
    r.stallSince = null
    r.mismatchSince = null
    this.io.changed()
    if (r.connected) {
      this.send(p, {
        at: this.io.now(),
        paused: true,
        rate: this.session.clock.rate,
        holdAt: null,
      })
    }
  }

  nudge(id: string, delta: number): void {
    const p = this.get(id)
    if (!p || p.offset === null)
      return
    this.setOffset(id, Math.round((p.offset + delta) * 1000) / 1000)
  }

  /** Set offset so that the participant's current position matches the current timeline position. */
  captureOffset(id: string): void {
    const p = this.get(id)
    const last = this.rt(id).last
    if (!p || p.role === 'anchor' || !last)
      return
    const now = this.io.now()
    // The video is in place already: aligned as usual, which leaves small differences to rate correction.
    const aligned = this.applyOffset(id, this.timelineAt(now) - extrapolate(last, now))
    if (aligned)
      this.align(aligned)
  }

  // ---------------------------------------------------------- global control

  play(): void {
    if (this.session.phase !== 'paused')
      return
    // Everything has finished: play again from the start of the earliest video.
    const time = this.finished
      ? Math.min(...this.session.participants.map(p => p.offset ?? 0))
      : this.session.clock.time
    this.setClock(time, this.io.now(), 'playing')
    this.alignAll()
  }

  pause(): void {
    if (this.session.phase === 'paused')
      return
    const now = this.io.now()
    this.setClock(this.timelineAt(now), now, 'paused')
    this.alignAll()
  }

  /** Move the timeline to `time`, keeping the play state. */
  seek(time: number): void {
    if (!this.anchor || !Number.isFinite(time))
      return
    this.setClock(time, this.io.now(), this.session.phase)
    this.alignAll()
  }

  setRate(rate: number): void {
    if (!this.anchor || !Number.isFinite(rate) || rate <= 0)
      return
    const now = this.io.now()
    this.setClock(this.timelineAt(now), now, this.session.phase, rate)
    this.alignAll()
  }

  // ------------------------------------------------------------------ input

  onEvent(id: string, ev: UserEvent): void {
    const p = this.get(id)
    if (!p)
      return
    const r = this.rt(id)
    if (!r.connected)
      return

    if (p.offset === null) {
      if (ev.kind === 'started')
        this.captureStartedFollower(p, ev)
      return
    }
    if (p.paused) {
      // Its own pauses and seeks don't move the others; playing it again brings it back.
      if (ev.kind === 'play')
        this.resumeByUser(p)
      return
    }
    // A start is told once the ad before it is over, which the last report may not know yet.
    if (r.last?.interrupted && ev.kind !== 'started')
      return
    // Its page was quicker than the command that takes it to the others.
    if (ev.early && r.placed)
      return

    const phase = this.session.phase
    // Videos play on in hidden tabs, and a paused timeline isn't started by looking at one. A video alone does as its
    // page likes.
    if (ev.byTab && this.session.participants.length > 1
      && ((ev.kind === 'pause' && phase !== 'paused') || (ev.kind === 'play' && phase === 'paused'))) {
      if (ev.kind === 'play') {
        this.align(p)
        return
      }
      // Played again where it is: a video sent elsewhere in a hidden tab is paused once more, by Chrome or its page. One
      // that refuses even so is asked again by the reports, at their pace.
      const now = this.io.now()
      if (now - r.replayedAt > SYNC.mismatchGraceMs) {
        r.replayedAt = now
        this.align(p, { seekThreshold: SYNC.hardDrift })
      }
      return
    }
    // Played or paused where its player put it: everyone stays where they are, and it joins them there.
    const strayed = ev.kind !== 'seek' && this.strayed(p)
    const timeline = strayed
      ? this.timelineAt(ev.at)
      : ev.time + p.offset
    const settled = strayed
      ? undefined
      : p
    switch (ev.kind) {
      case 'play':
        r.stallSince = null
        r.mismatchSince = null
        if (phase !== 'paused') {
          // The timeline already runs (e.g. this video was blocked or lagging): join it instead of moving everyone.
          this.align(p)
          break
        }
        this.setClock(timeline, ev.at, 'playing')
        this.alignAll(settled)
        break
      case 'started':
        // Alone, it played on by itself after its ad: nobody else is waited for.
        if (phase !== 'playing' && !(phase === 'buffering' && this.active().length === 1))
          break
        if (phase === 'buffering' || (this.reference(p.id)?.id === p.id && !this.underway(p, ev.time, ev.at)))
          this.setClock(timeline, ev.at, 'playing')
        this.captureAwaitingFollowers(ev.at)
        break
      case 'pause':
        r.stallSince = null
        this.setClock(timeline, ev.at, 'paused')
        this.alignAll(settled)
        break
      case 'seek':
        r.stallSince = null
        r.joining = false
        this.setClock(timeline, ev.at, phase)
        this.alignAll(p)
        break
      case 'rate':
        this.setClock(this.timelineAt(ev.at), ev.at, phase, ev.rate)
        this.alignAll(p)
        break
    }
  }

  onReport(id: string, report: PlaybackReport): void {
    const p = this.get(id)
    if (!p)
      return
    const r = this.rt(id)
    if (!r.connected)
      return
    const wasInterrupted = !!r.last?.interrupted
    const resumed = r.resumes
    r.last = report
    r.resumes = report.interrupted && (resumed || !!report.resumes)
    this.checkStranded()
    if (p.offset === null || p.paused)
      return

    const now = this.io.now()
    const phase = this.session.phase

    if (report.interrupted) {
      r.interruptedSince ??= now
      if (phase === 'playing' && !this.interruptionExpired(r, now))
        this.enterBuffering(now, null)
      // The ad came first when the video was played, or paused it before it could be told: everyone plays afterwards.
      // Only as it begins: whoever pauses during the ad means it.
      else if (phase === 'paused' && r.resumes && !resumed)
        this.awaitAll(now, this.timelineAt(now))
      return
    }
    r.interruptedSince = null
    // Players start the content as their ad ends, also if all were paused meanwhile.
    if (wasInterrupted && phase === 'paused') {
      this.align(p)
      return
    }

    const stalled = !report.paused && report.waiting
    if (!stalled)
      r.stallSince = null
    else if (r.stallSince === null)
      r.stallSince = now

    if (phase !== 'playing')
      return

    const target = this.targetAt(p, report.at)!
    if (!this.inRange(p, target))
      return

    if (stalled) {
      if (now - r.stallSince! >= SYNC.stallGraceMs)
        this.enterBuffering(now, p)
      return
    }

    if (this.reference()?.id === p.id) {
      if (!report.paused && !report.seeking && !this.underway(p, report.time, report.at)) {
        this.session.clock = { ...this.session.clock, time: report.time + p.offset, wall: report.at }
      }
      return
    }

    if (report.paused && r.held && !report.blocked) {
      this.align(p)
      return
    }
    if (report.paused) {
      r.mismatchSince ??= now
      if (report.blocked || now - r.mismatchSince < SYNC.mismatchGraceMs)
        return
      if (now - r.lastCommandAt > SYNC.resendMs)
        this.align(p)
      return
    }
    r.mismatchSince = null
    if (report.seeking || now < r.settleUntil)
      return

    const drift = report.time - target
    const magnitude = Math.abs(drift)
    if (magnitude > (report.rateLocked ? SYNC.lockedHardDrift : SYNC.hardDrift)) {
      this.align(p, { seekThreshold: 0 })
      return
    }
    if (report.rateLocked)
      return
    let correction = r.correction
    if (magnitude < SYNC.softRelease) {
      correction = 1
    }
    else if (magnitude > SYNC.softDrift || correction !== 1) {
      correction = 1 - Math.sign(drift) * Math.min(SYNC.maxCorrection, magnitude * SYNC.correctionGain)
    }
    if (Math.abs(correction - r.correction) > 0.004 || (correction === 1 && r.correction !== 1)) {
      r.correction = correction
      this.send(p, { at: now, rate: this.session.clock.rate * correction })
    }
  }

  /** Periodic housekeeping; call a few times per second while a session exists. */
  tick(): void {
    const now = this.io.now()
    for (const p of this.session.participants) {
      const r = this.rt(p.id)
      if (r.connected && r.last && now - r.last.at > SYNC.staleMs)
        this.disconnect(p.id)
    }
    this.checkStranded()

    const phase = this.session.phase
    if (phase === 'playing') {
      if (this.finished) {
        this.setClock(this.end()!, now, 'paused')
        this.alignAll()
        return
      }
      for (const p of this.active()) {
        const r = this.rt(p.id)
        if (r.stallSince !== null && now - r.stallSince >= SYNC.stallGraceMs) {
          this.enterBuffering(now, p)
          return
        }
      }
      this.updateHolds(now)
    }
    else if (phase === 'buffering') {
      this.tryReleaseBarrier(now)
    }
  }

  // --------------------------------------------------------------- internal

  private rt(id: string): Runtime {
    let r = this.runtime.get(id)
    if (!r) {
      r = {
        connected: false,
        last: null,
        lastCommandAt: 0,
        settleUntil: 0,
        correction: 1,
        stallSince: null,
        mismatchSince: null,
        held: false,
        interruptedSince: null,
        resumes: false,
        joining: false,
        placed: false,
        replayedAt: 0,
        sentTime: null,
        holdAt: undefined,
      }
      this.runtime.set(id, r)
    }
    return r
  }

  private duration(p: ParticipantRecord): number {
    const last = this.rt(p.id).last
    if (last && Number.isFinite(last.duration) && last.duration > 0 && !last.interrupted)
      return last.duration
    return p.duration
  }

  /** Connected participants that take part in sync. */
  private active(): ParticipantRecord[] {
    return this.session.participants.filter(p => p.offset !== null && !p.paused && this.rt(p.id).connected)
  }

  /** Participant whose playback drives the timeline clock. `playingId` is treated as playing. */
  private reference(playingId?: string): ParticipantRecord | undefined {
    const now = this.io.now()
    const ordered = [...this.session.participants].sort((a, b) => (a.role === 'anchor'
      ? -1
      : b.role === 'anchor'
        ? 1
        : 0))
    return ordered.find((p) => {
      const r = this.rt(p.id)
      const last = r.last
      if (p.offset === null || p.paused || !r.connected || !last)
        return false
      if (last.interrupted || last.blocked || (last.paused && p.id !== playingId) || this.strayed(p))
        return false
      return this.inRange(p, this.targetAt(p, now)!)
    })
  }

  /**
   * The video is where its player put it as it started up (`PlaybackReport.strayed`), or begins after the ad it was
   * connected during: the others don't go there.
   */
  private strayed(p: ParticipantRecord): boolean {
    const { last, joining, placed } = this.rt(p.id)
    return !!last && ((!!last.strayed && placed) || joining) && Math.abs(last.time - this.targetAt(p, last.at)!) > SYNC.hardDrift
  }

  private interruptionExpired(r: Runtime, now: number): boolean {
    return r.interruptedSince !== null && now - r.interruptedSince > SYNC.maxInterruptionMs
  }

  private checkStranded(): void {
    const now = this.io.now()
    const wanted = this.session.phase === 'playing'
      ? this.session.participants.filter(p => p.offset !== null && !p.paused && this.inRange(p, this.targetAt(p, now)!))
      : []
    const stranded = wanted.length > 0 && wanted.every((p) => {
      const { connected, last } = this.rt(p.id)
      return !connected || !!last?.blocked
    })
    if (stranded === this.stranded)
      return
    const time = this.timelineAt(now)
    this.stranded = stranded
    this.session.clock = { ...this.session.clock, time, wall: now }
    this.io.changed()
  }

  private setClock(time: number, wall: number, phase: Phase, rate = this.session.clock.rate): void {
    this.session.clock = { time, wall, rate }
    this.session.phase = phase
    this.io.changed()
  }

  private send(p: ParticipantRecord, command: ApplyCommand): void {
    const r = this.rt(p.id)
    r.lastCommandAt = this.io.now()
    if (command.time !== undefined) {
      r.sentTime = command.time
      r.joining = false
      r.placed = true
    }
    if (command.holdAt !== undefined)
      r.holdAt = command.holdAt
    this.io.apply(p, { ...command, baseRate: this.session.clock.rate })
  }

  /** Told `time`, `p` is still on its way to where it was sent, to join the others say: they don't go back for it. */
  private underway(p: ParticipantRecord, time: number, at: number): boolean {
    const target = this.targetAt(p, at)
    return target !== null && this.io.now() < this.rt(p.id).settleUntil && Math.abs(time - target) > SYNC.hardDrift
  }

  /** Bring a participant to the position and play state the timeline demands. */
  private align(p: ParticipantRecord, opts: { seekThreshold?: number } = {}): void {
    const now = this.io.now()
    const r = this.rt(p.id)
    const target = this.targetAt(p, now)
    if (target === null || r.last?.interrupted)
      return
    r.correction = 1
    r.mismatchSince = null
    r.settleUntil = now + SYNC.settleMs
    const rate = this.session.clock.rate
    const holdAt = this.holdPoint(p)
    r.held = !this.inRange(p, target)
    if (r.held) {
      // Played to its end naturally: leave it finished instead of rewinding it.
      if (target >= 0 && r.last?.ended && r.last.paused)
        return
      const duration = this.duration(p)
      const edge = target < 0
        ? 0
        : holdAt ?? Math.max(0, duration - SYNC.endMargin)
      this.send(p, {
        at: now,
        time: edge,
        paused: true,
        rate,
        seekThreshold: 0.1,
        holdAt,
      })
      return
    }
    const playing = this.session.phase === 'playing'
    this.send(p, {
      at: now,
      time: target,
      paused: !playing,
      rate,
      seekThreshold: opts.seekThreshold ?? (playing ? 0.25 : 0.05),
      holdAt,
    })
  }

  private alignAll(except?: ParticipantRecord): void {
    for (const p of this.active()) {
      if (p !== except)
        this.align(p)
    }
  }

  private enterBuffering(now: number, stalled: ParticipantRecord | null): void {
    if (this.session.phase !== 'playing')
      return
    // A video alone waits for its data by itself. Its ads hold the timeline, for others that join meanwhile.
    if (stalled && this.active().length < 2)
      return
    let time = this.timelineAt(now)
    const last = stalled && this.rt(stalled.id).last
    if (stalled && last && stalled.offset !== null && !this.strayed(stalled))
      time = Math.min(time, last.time + stalled.offset)
    this.awaitAll(now, time)
  }

  /** Everyone waits at `time` until all are ready, then plays. */
  private awaitAll(now: number, time: number): void {
    this.setClock(time, now, 'buffering')
    this.alignAll()
  }

  private tryReleaseBarrier(now: number): void {
    const participants = this.active().filter(p => this.inRange(p, this.targetAt(p, now)!))
    if (participants.length === 1 && this.playsAgain(participants[0])) {
      const [p] = participants
      const last = this.rt(p.id).last!
      this.rt(p.id).stallSince = null
      this.setClock(last.time + p.offset!, last.at, 'playing')
      this.alignAll(p)
      return
    }
    let ready = true
    for (const p of participants) {
      const r = this.rt(p.id)
      const last = r.last
      if (last?.interrupted && this.interruptionExpired(r, now))
        continue
      if (!last || last.interrupted) {
        ready = false
        continue
      }
      const target = this.targetAt(p, now)!
      const off = Math.abs(last.time - target)
      // Players seeking to keyframes land beside where they were sent, every time (Hulu, which breaks when sent there
      // over and over): once there was time to get there, as close as it gets.
      const landed = r.sentTime !== null && Math.abs(r.sentTime - target) < 1e-3 && now - r.lastCommandAt > SYNC.resendMs
        && off <= SYNC.barrierLanding
      const positioned = last.paused && (off <= SYNC.barrierTolerance || landed)
      if (!positioned) {
        ready = false
        if (now - r.lastCommandAt > SYNC.resendMs)
          this.align(p)
        continue
      }
      if (last.seeking || last.readyState < 3)
        ready = false
    }
    if (!ready)
      return
    for (const p of participants) this.rt(p.id).stallSince = null
    this.setClock(this.session.clock.time, now, 'playing')
    this.alignAll()
  }

  /** The video went on by itself, as players do after an ad: with nobody else to wait for, it isn't stopped for that. */
  private playsAgain(p: ParticipantRecord): boolean {
    const { last, lastCommandAt } = this.rt(p.id)
    return !!last && last.at > lastCommandAt && last.readyState >= 3 && !this.strayed(p)
      && !last.paused && !last.interrupted && !last.waiting && !last.seeking
  }

  /** Start participants whose range was reached, hold those that ran out of it. */
  private updateHolds(now: number): void {
    for (const p of this.active()) {
      const r = this.rt(p.id)
      const last = r.last
      if (!last || last.interrupted)
        continue
      // The timeline's end moved (a video removed or started elsewhere, a duration learned): tell where to hold now.
      const holdAt = this.holdPoint(p)
      if (r.holdAt === undefined || (r.holdAt === null) !== (holdAt === null)
        || (holdAt !== null && Math.abs(r.holdAt! - holdAt) > 1e-3)) {
        // Not a correction: other commands are not held back by it.
        r.holdAt = holdAt
        this.io.apply(p, { at: now, holdAt })
      }
      const inRange = this.inRange(p, this.targetAt(p, now)!)
      if (inRange && r.held) {
        this.align(p)
        continue
      }
      if (now - r.lastCommandAt < SYNC.resendMs)
        continue
      if (inRange && last.paused && !last.blocked) {
        r.mismatchSince ??= now
        if (now - r.mismatchSince >= SYNC.mismatchGraceMs)
          this.align(p)
      }
      else if (!inRange && !last.paused) {
        this.align(p)
      }
    }
  }

  /**
   * A paused follower was played in its tab: it joins the timeline at its current position, and starts the timeline
   * if that was paused, as playing any synced video does.
   */
  private resumeByUser(p: ParticipantRecord): void {
    delete p.paused
    this.io.changed()
    if (this.session.phase !== 'paused') {
      this.align(p)
      return
    }
    const now = this.io.now()
    this.setClock(this.timelineAt(now), now, 'playing')
    this.alignAll()
  }

  /** An awaiting follower was started by the user while the timeline plays. */
  private captureStartedFollower(p: ParticipantRecord, ev: UserEvent): void {
    if (this.session.phase !== 'playing' || !this.reference())
      return
    p.offset = this.timelineAt(ev.at) - ev.time
    const r = this.rt(p.id)
    r.settleUntil = this.io.now() + SYNC.settleMs
    this.io.changed()
    if (this.session.clock.rate !== 1) {
      this.send(p, {
        at: this.io.now(),
        rate: this.session.clock.rate,
      })
    }
  }

  /** The timeline was started by the user while awaiting followers were already playing. */
  private captureAwaitingFollowers(at: number): void {
    for (const p of this.session.participants) {
      const r = this.rt(p.id)
      if (p.offset !== null || !r.connected || !r.last)
        continue
      if (r.last.paused || r.last.waiting || r.last.interrupted)
        continue
      p.offset = this.timelineAt(at) - extrapolate(r.last, at)
      r.settleUntil = this.io.now() + SYNC.settleMs
      this.io.changed()
    }
  }
}
