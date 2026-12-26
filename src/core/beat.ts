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
 * sent 5 to 46 ms after they came up instead of 17, they are in time, and no more than three wait in the tab. After a
 * stall of the computer, Chrome brings up the pictures of a hidden video up to 12 ms earlier or later than before, for
 * good: videos turned then, although their pictures still came in time. So both sides have room for that at first.
 */
const EARLIEST_HELD = -12
const LATEST_HELD = 29
const EARLY_HELD = 0
/** The same as `TURN_AFTER` while videos find their moments: it goes unnoticed then. */
const TURN_SETTLING = 3
/**
 * How unevenly pages get on the screen, by when their animation frames are on average after a picture was noticed in its
 * tab (ms), linear in between. The decoder hands the picture over 2 ms before it is noticed, and with a hand-over queued,
 * the GPU does nothing else until the decoder is done with it: pages put together then take up to 5 ms longer, not all
 * of them. Measured in Firefox on Windows (NVIDIA) with two 4K videos of 60 fps, in 1170 stretches of a second on a
 * screen of 75 Hz: the jitter was 4.3 ms with frames 1.5 to 4.5 ms after the latest picture of either video, 4.9 ms with
 * 6 to 7.5 and 5.5 ms with 7.5 to 9 (8.4 before the next one).
 */
const WAITS = [
  [-13.7, 0],
  [-12.2, 0.04],
  [-11.4, 0.15],
  [-9.9, 0.6],
  [-8.4, 1],
  [-6.9, 0.35],
  [-5.3, 0.1],
  [0.8, 0.1],
  [3, 0],
] as const
/**
 * The beat moves to another moment once that would have saved this much unevenness (`WAITS`) per ms it is away, summed up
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
  /** The unevenness a better moment would have saved so far (`WORTH`), and the pictures since it was last looked for. */
  wasted: number
  since: number
  /** How far it was moved to other moments in all while leading, and how far the one it follows had been last. */
  travelled: number
  followed: { leader: Beat, travelled: number } | null
  /** When its latest frame came up in its tab, where known, evened out. */
  up: number | null
  /** How late its frames typically come up (`Beats.shift`). */
  late: number | null
}

/** `WAITS` at `after`, which is within half a `period`: at a high rate, the time before a picture is that after another. */
function waitAt(after: number, period: number): number {
  let sum = 0
  for (const at of [after - period, after, after + period]) {
    const i = WAITS.findIndex(([to]) => to > at)
    if (i <= 0)
      continue
    const [from, a] = WAITS[i - 1]!
    const [to, b] = WAITS[i]!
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
  /** When the latest picture joined. */
  private joined = 0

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
    Object.assign(beat, {
      period,
      seen: now,
      up: up === null
        ? null
        : up - off * (1 - UP_RATE),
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
    const [first, end] = settling
      ? [-EARLY_PLACED, latest]
      : [from + TURN_MARGIN, to - TURN_MARGIN]
    for (let moved = first; moved < end; moved += TRIED) {
      const c = cost(moved)
      if (c < lowest) {
        lowest = c
        best = moved
      }
    }
    beat.wasted = Math.max(0, beat.wasted + (costs - lowest - LITTLE) * LOOK_EVERY)
    const worth = settling
      ? WORTH_SETTLING
      : WORTH
    if (best === kept || (!outside && beat.wasted < worth * Math.abs(best - kept)))
      return kept
    beat.wasted = 0
    beat.home = best
    beat.travelled += best - kept
    return best
  }

  /** How unevenly pages get on the screen (`WAITS`) with pictures due at `due`, and drawn in the first frame from then. */
  private wait(due: number, period: number, now: number): number {
    let sum = 0
    for (const { up, period: other, seen } of this.beats.values()) {
      const times = Math.round(other / period)
      if (up === null || now - seen > FORGET_MS || times < 1 || Math.abs(other - times * period) > SAME * other)
        continue
      sum += waitAt(wrap(due + this.tick / 2 - up, period), period) / times
    }
    return sum
  }

  /** Whether there are refreshes to spare, for a late picture to be shown before the next one that is due already. */
  spare(now: number): boolean {
    return this.tick * REFRESHES < this.fastest(now)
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
