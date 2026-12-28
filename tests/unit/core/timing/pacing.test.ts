import { describe, expect, it } from 'vitest'
import { Beats } from '@/core/timing/beat'
import { FramePacer, FrameSchedule, RtpClock } from '@/core/timing/pacing'
import { FrameStamps } from '@/core/timing/stamps'
import recording from '../../../fixtures/arrivals-30fps.json'
import captured from '../../../fixtures/arrivals-capture.json'

/** 23.976 fps in microseconds. */
const FRAME = 1_000_000 / (24_000 / 1001)

/** Deterministic noise in [0, 1). */
function noise(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state / 2 ** 31
  }
}

function pace(inputs: number[]): number[] {
  const pacer = new FramePacer(1_000_000)
  return inputs.map(t => pacer.next(t))
}

const deltas = (values: number[]) => values.slice(1).map((v, i) => v - values[i]!)

/** Frames played evenly but stamped up to `jitter` µs late, starting at 10 s. */
function jittered(count: number, jitter: number, seed = 1): number[] {
  const random = noise(seed)
  return Array.from({ length: count }, (_, k) => 10_000_000 + k * FRAME + random() * jitter)
}

describe('framePacer', () => {
  it('passes timestamps through until it knows the frame duration', () => {
    const inputs = jittered(12, 12_000)
    expect(pace(inputs)).toEqual(inputs)
  })

  it('evens out jittered timestamps', () => {
    const inputs = jittered(480, 12_000)
    const outputs = pace(inputs)
    const settled = deltas(outputs).slice(60)
    const offBy = settled.map(d => Math.abs(d - FRAME))
    expect(Math.max(...deltas(inputs).slice(60).map(d => Math.abs(d - FRAME)))).toBeGreaterThan(10_000)
    expect(offBy.filter(d => d < 1_000).length / offBy.length).toBeGreaterThan(0.9)
    expect(Math.max(...offBy)).toBeLessThan(5_000)
  })

  it('never stamps a frame later than captured, and always increases', () => {
    const inputs = jittered(480, 20_000, 7)
    const outputs = pace(inputs)
    outputs.forEach((out, i) => expect(out).toBeLessThanOrEqual(inputs[i]!))
    deltas(outputs).forEach(d => expect(d).toBeGreaterThan(0))
  })

  it('evens out a refresh cadence that alternates around the frame', () => {
    // 6 and 8 refreshes of a 165 Hz screen, as captured from a hidden tab.
    const refresh = 1_000_000 / 165
    const inputs = Array.from({ length: 240 }, (_, k) => 5_000_000 + refresh * (7 * k + (k % 2)))
    const settled = deltas(pace(inputs)).slice(60)
    settled.forEach(d => expect(Math.abs(d - 7 * refresh)).toBeLessThan(1_000))
  })

  it('keeps the gap of a dropped frame', () => {
    const inputs = jittered(200, 8_000).filter((_, k) => k !== 150)
    const outputs = deltas(pace(inputs))
    expect(outputs[149]! / FRAME).toBeCloseTo(2, 0)
  })

  it('starts over from the input after a pause', () => {
    const before = jittered(100, 8_000)
    const after = jittered(100, 8_000, 3).map(t => t + 30_000_000)
    const outputs = pace([
      ...before,
      ...after,
    ])
    expect(outputs[100]).toBe(after[0])
    expect(Math.max(...deltas(outputs.slice(150)).map(d => Math.abs(d - FRAME)))).toBeLessThan(5_000)
  })

  it('drops a frame duration taken from a stuttering start', () => {
    // A 60 fps video that comes up at 11 fps for its first second or two.
    const start = Array.from({ length: 14 }, (_, k) => k * 89_310)
    const inputs = Array.from({ length: 120 }, (_, k) => start.at(-1)! + (k + 1) * 1_000_000 / 60)
    const pacer = new FramePacer(1_000_000)
    for (const t of [
      ...start,
      ...inputs,
    ])
      pacer.next(t)
    expect(pacer.period! / 1000).toBeCloseTo(1000 / 60, 1)
  })

  it('follows a source slightly slower than estimated', () => {
    const inputs = jittered(600, 10_000).map((t, k) => t + k * 300)
    const outputs = pace(inputs)
    const last = inputs.length - 1
    expect(inputs[last]! - outputs[last]!).toBeLessThan(15_000)
  })
})

describe('frameSchedule', () => {
  /** 23.976 fps in milliseconds, arriving up to `jitter` ms late, from 10 s on. */
  const arrivals = (count: number, jitter: number, seed = 1) => {
    const random = noise(seed)
    return Array.from({ length: count }, (_, k) => 10_000 + k * FRAME / 1000 + random() * jitter)
  }
  const schedule = (inputs: number[]) => {
    const s = new FrameSchedule()
    return inputs.map(t => s.due(t))
  }
  /** Refreshes of a 165 Hz screen between frames shown at the first refresh after they are due. */
  const refreshes = (due: number[]) => deltas(due.map(t => Math.ceil(t * 165 / 1000)))

  it('shows frames that arrive unevenly six and seven refreshes apart', () => {
    // As measured in the player: arrivals spread over 2 to 9 refreshes of 165 Hz.
    const inputs = arrivals(720, 25)
    const shown = refreshes(schedule(inputs)).slice(240)
    const arrived = refreshes(inputs).slice(240)
    const even = (gaps: number[]) => gaps.filter(n => n === 6 || n === 7).length / gaps.length
    expect(even(arrived)).toBeLessThan(0.5)
    expect(even(shown)).toBeGreaterThan(0.97)
  })

  it('is never due before the frame arrives, and holds it back no more than needed', () => {
    const inputs = arrivals(720, 25, 5)
    const due = schedule(inputs)
    due.forEach((t, i) => expect(t).toBeGreaterThanOrEqual(inputs[i]!))
    const held = due.slice(240).map((t, i) => t - inputs[240 + i]!)
    expect(Math.max(...held)).toBeLessThanOrEqual(50)
    expect(held.reduce((a, b) => a + b, 0) / held.length).toBeLessThan(20)
  })

  it('shows frames after a stall about as they come, without holding the others back for them', () => {
    // Frames 400 to 403 come together, 150 ms after frame 400 was due.
    const normal = arrivals(720, 10)
    const inputs = normal.map((t, k) => k >= 400 && k <= 403
      ? normal[400]! + 150 + (k - 400) * 0.1
      : t)
    const due = schedule(inputs)
    due.slice(400, 404).forEach((t, i) => expect(t - inputs[400 + i]!).toBeLessThanOrEqual(50))
    const held = (from: number) => due.slice(from).map((t, i) => t - inputs[from + i]!)
    expect(Math.max(...held(450))).toBeLessThan(25)
    // Once the stall is out of the lag window.
    expect(Math.max(...held(560))).toBeLessThan(12)
  })

  it('drops a frame duration that no longer holds after a stall', () => {
    // Playback starts faster than it goes on, as measured in the player: frames 38 ms apart, then a stall, then a film
    // at 23.976 fps captured on a 64 Hz timer (a hidden tab on Windows).
    const tick = 1000 / 64
    const random = noise(4)
    const start = Array.from({ length: 40 }, (_, k) => 10_000 + k * 38 + random() * 4)
    const from = start.at(-1)! + 200
    const film = Array.from({ length: 600 }, (_, k) => Math.ceil((from + k * FRAME / 1000 + random() * 6) / tick) * tick)
    const shown = refreshes(schedule([
      ...start,
      ...film,
    ])).slice(start.length + 240)
    expect(shown.filter(n => n === 6 || n === 7).length / shown.length).toBeGreaterThan(0.97)
  })

  it('drops a frame duration taken from the burst playback starts with', () => {
    // Recorded in the player: the first frames of a 30 fps video come in a burst, then on a 64 Hz timer. A duration
    // taken from the burst kept the grid falling behind, which restarted it with that duration every few frames.
    const inputs = recording.deltas.reduce<number[]>((at, d) => [
      ...at,
      at.at(-1)! + d,
    ], [10_000])
    const shown = refreshes(schedule(inputs)).slice(60)
    expect(shown.filter(n => n === 5 || n === 6).length / shown.length).toBeGreaterThan(0.97)
  })

  it('follows a playback rate correction', () => {
    // The engine plays a drifting video up to 5% faster for a while, then at its rate again.
    const random = noise(6)
    let at = 10_000
    const inputs = Array.from({ length: 900 }, (_, k) => {
      at += FRAME / 1000 / (k >= 300 && k < 600
        ? 1.05
        : 1)
      return at + random() * 20
    })
    const due = schedule(inputs)
    const even = (from: number, to: number) => {
      const gaps = refreshes(due.slice(from, to))
      return gaps.filter(n => n === 6 || n === 7).length / gaps.length
    }
    expect(even(420, 600)).toBeGreaterThan(0.95)
    expect(even(720, 900)).toBeGreaterThan(0.95)
    due.forEach((t, i) => expect(t - inputs[i]!).toBeLessThanOrEqual(50))
  })

  it('lowers the lag again once frames come evenly', () => {
    const inputs = [
      ...arrivals(360, 30),
      ...arrivals(720, 4, 9).map(t => t + 360 * FRAME / 1000),
    ]
    const due = schedule(inputs)
    const held = (from: number) => due.slice(from, from + 60).map((t, i) => t - inputs[from + i]!)
    expect(Math.max(...held(300))).toBeGreaterThan(15)
    expect(Math.max(...held(1000))).toBeLessThan(6)
  })
})

describe('rtpClock', () => {
  it('counts milliseconds across the wrap around of RTP timestamps', () => {
    const clock = new RtpClock()
    expect(clock.at(2 ** 32 - 900)).toBe(0)
    expect(clock.at(2 ** 32 - 450)).toBe(5)
    expect(clock.at(2700)).toBe(40)
    expect(clock.at(1800)).toBe(30)
  })
})

describe('frameSchedule with capture times', () => {
  const REFRESH = 1000 / 165
  const sum = (values: number[], start: number) => values.reduce<number[]>((at, d) => [
    ...at,
    at.at(-1)! + d,
  ], [start])
  const due = (arrivals: number[], rtp: (number | undefined)[]) => {
    const s = new FrameSchedule()
    return arrivals.map((a, i) => s.due(a, rtp[i]))
  }
  /**
   * Refreshes between the frames the player draws: in each animation frame, the latest one due by then.
   */
  const shown = (arrivals: number[], due: number[], phase: number) => {
    const drawn: number[] = []
    let next = 0
    for (let k = Math.ceil(arrivals[0]! / REFRESH); k * REFRESH < arrivals.at(-1)! + 200; k++) {
      const now = (k + phase) * REFRESH
      let drew = false
      while (next < arrivals.length && due[next]! <= now) {
        next++
        drew = true
      }
      if (drew)
        drawn.push(k)
    }
    return deltas(drawn)
  }
  /** Share of the gaps between frames shown of `frame` ms that are one of the two nearest whole refreshes. */
  const even = (gaps: number[], frame: number) =>
    gaps.filter(n => n === Math.floor(frame / REFRESH) || n === Math.ceil(frame / REFRESH)).length / gaps.length
  /** Capture times in RTP units of frames `frame` ms apart, starting at `start` ms. */
  const rtpOf = (count: number, frame: number, start = 1000) =>
    Array.from({ length: count }, (_, k) => Math.round((start + k * frame) * 90))

  it('shows recorded frames evenly', () => {
    for (const video of captured.videos) {
      const arrivals = sum(video.arrivals, 10_000)
      const rtp = sum(video.rtp, 1_000_000)
      const frame = (rtp.at(-1)! - rtp[0]!) / 90 / (rtp.length - 1)
      const paced = due(arrivals, rtp)
      const byArrival = due(arrivals, [])
      for (const phase of [0.1, 0.5, 0.9]) {
        expect(even(shown(arrivals, paced, phase).slice(240), frame)).toBeGreaterThan(0.99)
        expect(even(shown(arrivals, byArrival, phase).slice(240), frame)).toBeLessThan(0.99)
      }
      const held = paced.map((t, i) => t - arrivals[i]!)
      held.forEach(h => expect(h).toBeGreaterThanOrEqual(0))
      expect(Math.max(...held)).toBeLessThanOrEqual(50)
      expect(held.slice(240).reduce((a, b) => a + b, 0) / (held.length - 240)).toBeLessThan(25)
    }
  })

  it('takes no frame that comes late for a dropped one', () => {
    // A film at 23.976 fps arriving up to 10 ms late, and frame 300 a whole frame later than that.
    const random = noise(2)
    const rtp = rtpOf(600, FRAME / 1000)
    const arrivals = rtp.map((r, k) => 10_000 + r / 90 + random() * 10 + (k === 300
      ? FRAME / 1000
      : 0))
    const paced = due(arrivals, rtp)
    deltas(paced.slice(250, 350)).forEach((d, i) => {
      if (i !== 49 && i !== 50)
        expect(d).toBeCloseTo(FRAME / 1000, 0)
    })
  })

  it('shows a stall and the frames held up by it as they come, without raising the lag', () => {
    // As measured when a source tab seeks: frames keep their capture times but come 400 ms late, then in a burst
    // that catches up over 20 frames.
    const random = noise(3)
    const rtp = rtpOf(900, FRAME / 1000)
    const arrivals = rtp.map((r, k) => 10_000 + r / 90 + random() * 20 + (k >= 400 && k < 420
      ? 400 * (420 - k) / 20
      : 0))
    const paced = due(arrivals, rtp)
    const held = (from: number, to: number) => Math.max(...paced.slice(from, to).map((t, i) => t - arrivals[from + i]!))
    for (let k = 400; k < 410; k++)
      expect(paced[k]).toBe(arrivals[k])
    expect(held(430, 900)).toBeLessThan(held(200, 400) + 3)
    expect(even(shown(arrivals, paced, 0.5).slice(450), FRAME / 1000)).toBeGreaterThan(0.99)
  })

  it('follows a capture clock that drifts from the local one', () => {
    // Two and a half times as far as measured: 1 ms a second, either way.
    for (const drift of [0.001, -0.001]) {
      const random = noise(5)
      const rtp = rtpOf(2400, FRAME / 1000)
      const arrivals = rtp.map(r => 10_000 + r / 90 * (1 + drift) + random() * 20)
      const paced = due(arrivals, rtp)
      expect(even(shown(arrivals, paced, 0.5).slice(240), FRAME / 1000)).toBeGreaterThan(0.99)
      const held = paced.slice(1200).map((t, i) => t - arrivals[1200 + i]!)
      expect(held.reduce((a, b) => a + b, 0) / held.length).toBeLessThan(35)
    }
  })

  it('starts over after a gap in the capture times, as late as frames came before', () => {
    const random = noise(8)
    const rtp = [
      ...rtpOf(400, FRAME / 1000),
      ...rtpOf(400, FRAME / 1000, 60_000),
    ]
    const arrivals = rtp.map((_, k) => 10_000 + k * FRAME / 1000 + (k >= 400
      ? 1000
      : 0) + random() * 20)
    const paced = due(arrivals, rtp)
    const held = (from: number, to: number) => paced.slice(from, to).map((t, i) => t - arrivals[from + i]!)
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
    expect(Math.abs(mean(held(400, 500)) - mean(held(300, 400)))).toBeLessThan(5)
    expect(even(shown(arrivals, paced, 0.5).slice(420), FRAME / 1000)).toBeGreaterThan(0.97)
  })
})

describe('raw frame timing', () => {
  it('keeps 60 fps draws on cadence through an isolated late upload', () => {
    const schedule = new FrameSchedule('raw')
    const times = Array.from({ length: 600 }, (_, i) => {
      const capture = i * 1000 / 60
      // Frame 300 arrives just before the next one, which is itself late.
      const delay = i === 300
        ? 32
        : i === 301
          ? 16
          : i % 4
      return schedule.due(capture + delay, i * 1500) - capture
    })
    expect(times[300]).toBeGreaterThanOrEqual(32)
    for (const lag of times.slice(301)) {
      expect(lag).toBeGreaterThan(21)
      expect(lag).toBeLessThan(26)
    }
  })

  it('keeps film frames evenly spaced when a picture arrives early and after a gap', () => {
    const raw = new FrameSchedule('raw')
    const due = Array.from({ length: 300 }, (_, i) => {
      const capture = i * 1000 / 24 + (i >= 200
        ? 1000
        : 0)
      const arrival = capture + (i === 100
        ? 0
        : 25)
      const time = raw.due(arrival, Math.round(capture * 90))
      expect(time).toBeGreaterThanOrEqual(arrival)
      expect(time - arrival).toBeLessThanOrEqual(50)
      return time
    })
    for (const [i, delta] of deltas(due).entries()) {
      expect(delta).toBeCloseTo(1000 / 24 + (i === 199
        ? 1000
        : 0), 2)
    }
  })

  /**
   * Two videos of 60 fps in hidden tabs, whose pictures come up `phases[id](second)` ms after their media times, and up to
   * 4 ms later than that as they are looked for on a timer: when each one was sent and shown.
   */
  function hold(seconds: number, phases: ((second: number) => number)[]) {
    const period = 1000 / 60
    const beats = new Beats()
    const random = noise(7)
    const tabs = phases.map((phase, id) => {
      const stamps = new FrameStamps('raw')
      const schedule = new FrameSchedule('raw', (due, period, late) => beats.shift(id, due, period, due, null, late))
      return {
        phase,
        stamps,
        schedule,
        sent: [] as number[],
        shown: [] as number[],
        waited: [] as number[],
      }
    })
    for (let i = 0; i < seconds * 60; i++) {
      for (const { phase, stamps, schedule, sent, shown, waited } of tabs) {
        const media = 1000 + i * period
        const up = media + phase(i / 60) + random() * 4
        const stamp = stamps.stamp(media * 1000, 1, up * 1000)! / 1000
        const late = stamps.lateness / 1000
        const at = Math.max(up, stamp + (schedule.hold ?? late))
        sent.push(at)
        waited.push(at - up)
        shown.push(schedule.due(at + 1, Math.round(stamp * 90), { age: at - stamp, late }))
      }
    }
    return tabs
  }

  it('has pictures sent and shown at the same moments whatever their phases, where the tab holds them back', () => {
    const period = 1000 / 60
    const [a, b] = hold(5, [
      () => 0,
      () => 11,
    ])
    const wrapped = (x: number) => Math.abs(x - Math.round(x / period) * period)
    for (let i = 150; i < 300; i++) {
      expect(wrapped(b!.sent[i]! - a!.sent[i]!)).toBeLessThan(0.1)
      expect(wrapped(b!.shown[i]! - a!.shown[i]!)).toBeLessThan(0.1)
      expect(b!.shown[i]! - b!.sent[i]!).toBeCloseTo(7.5, 1)
    }
  })

  it.each([
    [24, 23.5],
    [50, 35],
    [60, 31.67],
  ])('shows pictures of %i fps once their next one came up and a texture was decoded into since, or as soon as others', (fps, after) => {
    const schedule = new FrameSchedule('raw')
    let due = 0
    for (let i = 0; i < 300; i++) {
      const at = 1000 + i * 1000 / fps
      const age = schedule.hold ?? 0
      due = schedule.due(at + age, Math.round(at * 90), { age, late: 0 }) - at
    }
    expect(due).toBeCloseTo(after, 0)
  })

  it('keeps showing pictures as evenly while the tabs bring them up earlier or later than before', () => {
    // As in Chrome after the computer was busy for a moment: for seconds or for good, up to 12 ms against each other.
    const jumps = [0, 8, -4, 3, -3, 6, 7, -2]
    const moving = (from: number) => (second: number) => jumps[Math.max(0, Math.floor((second + from) / 7)) % jumps.length]!
    for (const [apart, from] of [
      [0, 0],
      [4, 3],
      [8, 14],
      [12, 24],
      [16, 38],
    ] as const) {
      const tabs = hold(60, [
        moving(0),
        second => apart + moving(from)(second),
      ])
      for (const { shown, waited } of tabs) {
        const uneven = deltas(shown).slice(240).map(d => Math.abs(d - 1000 / 60))
        expect(Math.max(...uneven)).toBeLessThan(0.1)
        // They still come in time, and hardly ever more than three wait in the tab.
        expect(Math.min(...waited.slice(240))).toBeGreaterThan(0)
        expect(Math.max(...waited.slice(240))).toBeLessThan(56)
      }
    }
  })
})
