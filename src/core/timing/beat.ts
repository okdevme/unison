/** Pictures slower than this don't lead (ms a frame, 40 fps): two of them don't change the page often. */
const SLOWEST = 25
/** Share of a period two of them may differ by and still count as the same, or as a whole multiple. */
const SAME = 0.004
/** The leading picture's frames keep to its beat while they are due this close to it, in ms. */
const SLACK = 0.75
/** A picture without a new frame for this long (ms) no longer leads: it is paused or gone. */
const FORGET_MS = 500
/** Frames may be shown this much earlier (ms) than they would be alone to fall on the beat, later otherwise. */
const EARLY = 4
/**
 * The same for pictures whose tab tells when they came up (`Beat.up`), as their moment is chosen (`Beats.place`). These are
 * Firefox's packed ones, which take 12 to 22 ms to the player, but up to 60 ms at times: shown earlier, more came too late.
 */
const EARLY_PLACED = 2
/**
 * Frames go the way they went last until they would be shown this much (ms) earlier or later than others may be, before
 * they turn to the other side. At each turn they slip by a whole picture, and one gets lost, so it mustn't come from the
 * few ms their moments wander.
 */
const TURN_AFTER = 6
/**
 * How much earlier and later (ms) pictures may be shown before they turn that their tab holds back (Chrome's bitmaps):
 * sent 13 to 54 ms after they came up instead of 25, they are in time, and few enough wait in the tab (it sends one sooner
 * once there are more than three). After a stall of the computer, Chrome brings up the pictures of a hidden video up to 12
 * ms earlier or later than before, for good: videos turned then, although their pictures still came in time. So both sides
 * have room for that at first.
 */
const EARLIEST_HELD = -12
const LATEST_HELD = 29
const EARLY_HELD = 0
/** The same as `TURN_AFTER` while videos find their moments: it goes unnoticed then. */
const TURN_SETTLING = 3
/**
 * How many pages come late (relative), by when they are put together after a picture was noticed in its tab (ms), linear in
 * between: Firefox does that at the tick after the one they were drawn at. About 2 ms before a picture is noticed, Firefox
 * copies the next one the decoder hands over, in the same queue of the GPU as it puts pages together in, and that waits for
 * the decoder. Measured in Firefox on Windows (NVIDIA) with two 4K videos of 60 fps, one in full screen with the other inset
 * (7,200 pictures at each rate, H.264; the same with VP9): around that moment, 60 % of the pages came late at 165 Hz, 50 % at
 * 144 and 4 % at 120, in the 5 ms after it up to 8 % (the tabs copy the pictures then), at others next to none.
 */
const WAITS = [
  [-4.2, 0],
  [-3.6, 0.04],
  [-2.8, 1],
  [-1.7, 1],
  [-1.2, 0.3],
  [-0.5, 0.15],
  [0.5, 0.1],
  [3, 0.06],
  [5.5, 0.04],
  [6.5, 0],
] as const
/**
 * The same for a video that plays alone. The GPU runs at half its clock then (P3, 900 MHz instead of 1700), so everything
 * takes longer. Pages put together 10 to 13 ms after a picture came up lost 1 % of the pictures: always the one a few before
 * a keyframe, whose decoding (10 to 50 times the bytes) held them up until the next one was due. Of those 3 to 9 ms after
 * it, 0.05 %. (Three moments with 3,600 pictures each, at 144 and 165 Hz.)
 */
const WAITS_ALONE = [
  [-7.7, 0],
  [-6.7, 0.15],
  [-5.7, 0.3],
  [-4, 0.5],
  [-2.8, 1],
  [-1.7, 1],
  [-0.5, 0.6],
  [2, 0.35],
  [3, 0.2],
  [4.5, 0.07],
  [6, 0],
] as const
/** With this long between ticks (ms), as at 60 and 75 Hz, hardly any page came late, whatever the moment. */
const ROOMY = 12
/** Pictures the cost of a moment is taken from: at 144 Hz, every fifth has the same place between two ticks. */
const AVERAGED = 5
/** They are taken to be due this much (ms) apart beyond that, so that moments right at a tick aren't trusted. */
const BLUR = 0.7
/**
 * The beat moves to another moment once that would have saved this much (`WAITS`) per ms it is away, summed up
 * over the pictures shown meanwhile: a clearly better one after a few seconds, a slightly better one after many. The videos'
 * pictures may come up at other moments than before at any time, as they are kept in step. Sooner for a while after a
 * video joined, when all of them find their moments (`SETTLE_MS`).
 */
const WORTH = 15
const WORTH_SETTLING = 0.5
const SETTLE_MS = 2000
/** A better moment is looked for at every so many pictures. */
const LOOK_EVERY = 8
/** Savings per picture that don't count: when pictures come up isn't known that exactly. */
const LITTLE = 0.05
/** To a moment this close (ms) that is better by this much, the beat glides (`GLIDE`) from when it is seen on. */
const CLOSE = 2.5
const BETTER = 0.01
/** What moments 1 ms further away cost: of equally good ones, the beat moves to the closest. */
const FAR = 0.004
/** What a moment costs that brings another picture this close (ms) to where it turns to the other side (`TURN_AFTER`). */
const TURN = 0.2
const TURN_MARGIN = 3
/** Share of the difference a video's moments follow where its pictures come up by per frame. */
const UP_RATE = 0.05
/**
 * Share by which the beat of a leading picture is taken back per frame to where it was put. Otherwise it wandered: it
 * goes on from frame to frame by an estimated period, 0.01 ms off at times, and after a minute or so it had come to the
 * turn, where all pictures slipped by one.
 */
const HOME_RATE = 0.05
/**
 * How much (ms per frame) the beat of a leading picture without known moments (`up`) goes back to when its frames would be
 * shown alone. Its pictures come up at other moments at times: followed at once, all pictures of the player moved.
 */
const GLIDE = 0.02
/** Moments are tried this far apart (ms). */
const TRIED = 0.5
/** Pictures may wait for one another where the screen has this many times more refreshes than they come. */
const REFRESHES = 1.2
/**
 * The shortest tick with a pulse (ms, up to 144 Hz). At 165 Hz it cost most, 0.15 of a core and a fifth of the GPU's load,
 * and pictures were no more even with it than without.
 */
const PULSE_TICK = 6.5

/** When frames of a picture are due: at `at` (ms) and every `period` ms before and after. */
interface Beat {
  at: number
  period: number
  /** When its latest frame came. */
  seen: number
  /** How far its frames were moved last, null for the first one. */
  moved: number | null
  /** How far they may be moved (`rangeOf`). */
  range: readonly [number, number]
  /** How far they are to be moved while it leads. */
  home: number
  /** What a better moment would have saved so far (`WORTH`), and the pictures since it was last looked for. */
  wasted: number
  since: number
  /** How far it was moved to other moments in all while leading, and how far the one it follows had been last. */
  travelled: number
  followed: { leader: Beat, travelled: number } | null
  /** When its latest frame came up in its tab, where known, evened out, and when that one was due. */
  up: number | null
  due: number
  /** How late its frames typically come up (`Beats.shift`). */
  late: number | null
}

/** `waits` at `after`, which is within half a `period`: at a high rate, the time before a picture is that after another. */
function waitAt(waits: typeof WAITS | typeof WAITS_ALONE, after: number, period: number): number {
  let sum = 0
  for (const at of [after - period, after, after + period]) {
    const i = waits.findIndex(([to]) => to > at)
    if (i <= 0)
      continue
    const [from, a] = waits[i - 1]!
    const [to, b] = waits[i]!
    sum += a + (b - a) * (at - from) / (to - from)
  }
  return sum
}

/** `x` wrapped into -`period` / 2 to `period` / 2. */
function wrap(x: number, period: number): number {
  return x - Math.round(x / period) * period
}

/**
 * Has the pictures of a player show their frames at the same moments, where their frame rates allow it: two videos of
 * 60 fps then change the page 60 times a second rather than up to 120, and the browser puts it together half as often.
 *
 * The fastest picture leads (of equally fast ones the one that came first), and those of the same rate, or a whole
 * fraction of it, move their frames onto its beat.
 */
export class Beats {
  private readonly beats = new Map<number, Beat>()
  /** Time between two animation frames (ms), where known. */
  tick = Infinity
  /** When one of them is, as the browser tells it, and how much earlier than it is there (ms, `SteadyFrames`). */
  tickAt = 0
  tickEarly = 0
  /** The latter evened out, as moments are chosen by it. */
  private early = 0
  /** When the latest picture joined. */
  private joined = 0

  /** Whether ticks are long, as at 60 and 75 Hz (`ROOMY`). */
  private get roomy(): boolean {
    return this.tick > ROOMY
  }

  /**
   * How much later (earlier if negative) to show the frames of picture `id`, which come every `period` ms, one of them
   * due at `due`. `up`: when it came up in its tab, where known. `late`: how late pictures typically come up of a tab that
   * holds them back for as long as asked; `due` goes by that.
   */
  shift(id: number, due: number, period: number, now: number, up: number | null = null, late: number | null = null): number {
    let beat = this.beats.get(id)
    if (!beat || now - beat.seen > FORGET_MS)
      this.joined = now
    if (!beat) {
      this.beats.set(id, beat = {
        at: due,
        period,
        seen: now,
        moved: null,
        range: [0, 0],
        home: 0,
        wasted: 0,
        since: LOOK_EVERY,
        travelled: 0,
        followed: null,
        up,
        due,
        late,
      })
    }
    // Known, as it may be more than half a period, which looks like less than that to the other side.
    if (beat.moved !== null && late !== null && beat.late !== null)
      beat.moved += beat.late - late
    beat.late = late
    const leader = this.leader(id, beat, now)
    const off = up === null || beat.up === null
      ? 0
      : wrap(up - beat.up, period)
    const evened = up === null
      ? null
      : up - off * (1 - UP_RATE)
    // When frames come up wanders by 1 to 3 ms within seconds from when they are due. Kept that far from the latter, pages were
    // put together at the hand-over of the next one again and again.
    if (evened !== null && beat.up !== null && !this.roomy)
      beat.home += wrap(evened - beat.up - due + beat.due, period)
    Object.assign(beat, {
      period,
      seen: now,
      up: evened,
      due,
    })
    const placed = !leader && up !== null && this.tick < Infinity
    // Where the leading one moved, this one goes along, rather than to the closest of its frames.
    const along = leader && beat.followed?.leader === leader
      ? leader.travelled - beat.followed.travelled
      : 0
    beat.followed = leader && { leader, travelled: leader.travelled }
    const settling = this.settling(now)
    const early = late !== null
      ? EARLY_HELD
      : up === null
        ? EARLY
        : EARLY_PLACED
    beat.range = rangeOf(leader?.period ?? period, early, late !== null, settling)
    const moved = leader
      ? follow(leader, beat.moved === null
          ? null
          : beat.moved + along, due, period, early, beat.range)
      : placed
        ? this.place(beat, due, now)
        : this.keep(beat, due, now)
    beat.at = due + moved
    beat.moved = moved
    if (!placed)
      beat.home = moved
    return moved
  }

  /** Whether a video joined lately. */
  private settling(now: number): boolean {
    return now - this.joined < SETTLE_MS
  }

  /**
   * Keeps the frames of a leading picture on its beat, whenever its pictures come up, as long as they are in time for it.
   * The beat goes back to where they would be shown alone (`GLIDE`), as far as no other picture gets close to where it
   * turns (`TURN_MARGIN`), and away from there. A video 1 ms from it stayed there for 20 s and then turned after all.
   */
  private keep(beat: Beat, due: number, now: number): number {
    const { period, range: [from, to] } = beat
    const last = beat.moved ?? 0
    const at = wrap(beat.at - due - last, period) + last
    if (this.settling(now)) {
      return Math.abs(at) <= SLACK
        ? at
        : 0
    }
    const kept = Math.min(to, Math.max(from, at))
    // Those that follow it are shown earlier or later than they would be alone by as much more as it is.
    const others = this.others(beat, now)
    const early = others.some(({ moved, range: [first] }) => moved !== null && moved < first + TURN_MARGIN)
    const late = others.some(({ moved, range: [, last] }) => moved !== null && moved > last - TURN_MARGIN)
    if (early || late) {
      return early && late
        ? kept
        : Math.min(to, Math.max(from, kept + (early
            ? GLIDE
            : -GLIDE)))
    }
    return kept - Math.sign(kept) * Math.min(GLIDE, Math.abs(kept))
  }

  /** The other pictures shown at the moment. */
  private others(beat: Beat, now: number): Beat[] {
    return [
      ...this.beats.values(),
    ].filter(other => other !== beat && now - other.seen <= FORGET_MS)
  }

  /**
   * Puts the beat of a leading picture where pages wait the least for the decoders of all videos (`WAITS`).
   * It stays there until another moment has been better for long enough (`WORTH`).
   */
  private place(beat: Beat, due: number, now: number): number {
    const { period, home } = beat
    const settling = this.settling(now)
    const latest = Math.min(period, 1000 / 60) - EARLY_PLACED
    const from = -EARLY_PLACED - TURN_AFTER
    const to = latest + TURN_AFTER
    // Where the beat is now, seen from this frame.
    const last = beat.moved ?? 0
    const at = wrap(beat.at - due - last, period) + last
    const kept = at + (home - at) * HOME_RATE
    this.early += (this.tickEarly - this.early) * UP_RATE
    const outside = kept < from || kept > to
    if (!outside && ++beat.since < LOOK_EVERY)
      return kept
    beat.since = 0
    const others = this.others(beat, now)
    const cost = (moved: number) => {
      const turning = others.filter(({ moved: by }) => by !== null && (by + moved - kept < from + TURN_MARGIN || by + moved - kept > to - TURN_MARGIN))
      return this.wait(due + moved, period, now) + FAR * Math.abs(moved - kept) + (settling
        ? 0
        : TURN * turning.length)
    }
    const costs = cost(kept)
    let best = kept
    let lowest = outside
      ? Infinity
      : costs
    let closest = kept
    let close = costs - BETTER
    const [first, end] = settling
      ? [-EARLY_PLACED, latest]
      : [from + TURN_MARGIN, to - TURN_MARGIN]
    for (let moved = first; moved < end; moved += TRIED) {
      const c = cost(moved)
      if (c < lowest) {
        lowest = c
        best = moved
      }
      if (c < close && Math.abs(moved - kept) <= CLOSE) {
        close = c
        closest = moved
      }
    }
    beat.wasted = Math.max(0, beat.wasted + (costs - lowest - LITTLE) * LOOK_EVERY)
    const worth = settling
      ? WORTH_SETTLING
      : WORTH
    if (best === kept || (!outside && beat.wasted < worth * Math.abs(best - kept))) {
      const way = closest - kept
      beat.home += Math.sign(way) * Math.min(GLIDE * LOOK_EVERY, Math.abs(way))
      return kept
    }
    beat.wasted = 0
    beat.home = best
    beat.travelled += best - kept
    return best
  }

  /** How many pages come late (`WAITS`, `WAITS_ALONE`) with pictures due at `due`, and drawn at the first tick from then. */
  private wait(due: number, period: number, now: number): number {
    const { tick, tickAt, early } = this
    if (this.roomy)
      return 0
    const ups = [
      ...this.beats.values(),
    ].filter(({ up, period: other, seen }) => {
      const times = Math.round(other / period)
      return up !== null && now - seen <= FORGET_MS && times >= 1 && Math.abs(other - times * period) <= SAME * other
    })
    const waits = ups.length > 1
      ? WAITS
      : WAITS_ALONE
    let sum = 0
    for (let i = 0; i < AVERAGED; i++) {
      const at = due + i * period + (i - (AVERAGED - 1) / 2) * BLUR
      const drawn = tickAt + Math.ceil((at - tickAt) / tick) * tick
      const together = drawn + early + tick
      for (const { up, period: other } of ups)
        sum += waitAt(waits, wrap(together - up!, period), period) / Math.round(other / period)
    }
    return sum / AVERAGED
  }

  /** Whether there are refreshes to spare, for a late picture to be shown before the next one that is due already. */
  spare(now: number): boolean {
    return this.tick * REFRESHES < this.fastest(now)
  }

  /** Whether a fast picture (40 fps or more) is shown on a screen with refreshes to spare, which don't all change the page. */
  leavesRefreshes(now: number): boolean {
    return this.spare(now) && this.fastest(now) <= SLOWEST
  }

  /** The same on a screen whose ticks aren't too short for the page to change at all of them, up to 144 Hz (`setPulse`). */
  leavesPulseRefreshes(now: number): boolean {
    return this.tick >= PULSE_TICK && this.leavesRefreshes(now)
  }

  /** The same on a screen with long ticks, such as one of 75 Hz. */
  leavesLongRefreshes(now: number): boolean {
    return this.roomy && this.leavesRefreshes(now)
  }

  /** Picture `id` is gone. */
  drop(id: number): void {
    this.beats.delete(id)
  }

  /** How often the fastest picture changes (ms). */
  private fastest(now: number): number {
    return Math.min(...[
      ...this.beats.values(),
    ].filter(({ seen }) => now - seen <= FORGET_MS).map(({ period }) => period))
  }

  /** The picture that picture `id` follows, unless it leads itself. */
  private leader(id: number, own: Beat, now: number): Beat | null {
    let best: [number, Beat] = [id, own]
    for (const [other, beat] of this.beats) {
      if (other !== id && now - beat.seen <= FORGET_MS && faster([other, beat], best))
        best = [other, beat]
    }
    return best[0] === id || best[1].period > SLOWEST
      ? null
      : best[1]
  }
}

function faster([a, { period: x }]: [number, Beat], [b, { period: y }]: [number, Beat]): boolean {
  return Math.abs(x - y) <= SAME * y
    ? a < b
    : x < y
}

/**
 * How far frames may be moved: from `early` ms earlier to `step`, the time between two beats, later, and further to
 * either side before they turn to the other one.
 */
function rangeOf(step: number, early: number, held: boolean, settling: boolean): [number, number] {
  const beyond = settling
    ? TURN_SETTLING
    : TURN_AFTER
  const from = -early - beyond
  const to = step - early + beyond
  return held && !settling
    ? [
        EARLIEST_HELD,
        Math.max(LATEST_HELD, to),
      ]
    : [from, to]
}

function follow(leader: Beat, moved: number | null, due: number, period: number, early: number, [from, to]: readonly [number, number]): number {
  const step = leader.period
  if (Math.abs(period - Math.round(period / step) * step) > SAME * period)
    return 0
  let shift = wrap(leader.at - due, step)
  if (shift < -early)
    shift += step
  else if (shift > step - early)
    shift -= step
  if (moved === null)
    return shift
  // Near the turn, stay on the side taken before.
  const other = shift > moved
    ? shift - step
    : shift + step
  return Math.abs(other - moved) < Math.abs(shift - moved) && other >= from && other <= to
    ? other
    : shift
}
