import type { ApplyCommand, ParticipantRecord, PlaybackReport } from '@/core/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { emptySession, SYNC, SyncEngine } from '@/core/sync/engine'
import { PlaybackClock } from '@/core/timing/playback-clock'

let now = 1_000_000
const sent: { id: string, command: ApplyCommand }[] = []

function makeEngine() {
  sent.length = 0
  return new SyncEngine(emptySession(now), {
    now: () => now,
    apply: (p, command) => sent.push({ id: p.id, command }),
    changed: () => {},
  })
}

function record(id: string, duration = 600): Omit<ParticipantRecord, 'role' | 'offset'> {
  return {
    id,
    tabId: 1,
    frameId: 0,
    candidateId: 'c',
    urlKey: id,
    url: `https://x/${id}`,
    title: id,
    duration,
  }
}

function report(over: Partial<PlaybackReport> = {}): PlaybackReport {
  return {
    at: now,
    time: 0,
    paused: true,
    rate: 1,
    readyState: 4,
    seeking: false,
    waiting: false,
    duration: 600,
    interrupted: false,
    blocked: false,
    ended: false,
    rateLocked: false,
    volume: 1,
    muted: false,
    protected: false,
    ...over,
  }
}

function last(id: string) {
  return [...sent].reverse().find(s => s.id === id)?.command
}

/** Anchor paused at 100 s, follower with offset 30 paused at 70 s. */
function syncedPair() {
  const e = makeEngine()
  e.setAnchor(record('a'), { time: 100, paused: true })
  e.connect('a', report({ time: 100 }), { align: false })
  e.addFollower(record('f'))
  e.connect('f', report({ time: 70 }), { align: false })
  e.setOffset('f', 30)
  sent.length = 0
  return e
}

beforeEach(() => {
  now = 1_000_000
})

describe('structure', () => {
  it('requires an anchor before followers', () => {
    const e = makeEngine()
    expect(() => e.addFollower(record('f'))).toThrow()
  })

  it('new followers await an offset and receive no commands', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 0, paused: false })
    e.connect('a', report({ paused: false }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report())
    expect(e.status(e.get('f')!)).toBe('awaiting-offset')
    e.onEvent('a', {
      kind: 'pause',
      at: now,
      time: 5,
      rate: 1,
    })
    expect(sent.filter(s => s.id === 'f')).toHaveLength(0)
  })

  it('removing the anchor resets the session', () => {
    const e = syncedPair()
    const removed = e.remove('a')
    expect(removed.map(p => p.id).sort()).toEqual(['a', 'f'])
    expect(e.participants).toHaveLength(0)
  })

  it('removing a follower keeps the anchor', () => {
    const e = syncedPair()
    e.remove('f')
    expect(e.participants.map(p => p.id)).toEqual(['a'])
  })
})

describe('offsets', () => {
  it('manual offset aligns the follower', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: true })
    e.connect('a', report({ time: 100 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 0 }), { align: false })
    e.setOffset('f', 40)
    expect(last('f')).toMatchObject({ time: 60, paused: true })
    expect(e.status(e.get('f')!)).toBe('synced')
  })

  it('follower added with a known offset is aligned on connect', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: true })
    e.connect('a', report({ time: 100 }), { align: false })
    e.addFollower(record('f'), 40)
    e.connect('f', report({ time: 0 }))
    expect(e.get('f')!.offset).toBe(40)
    expect(last('f')).toMatchObject({ time: 60, paused: true })
    expect(e.status(e.get('f')!)).toBe('synced')
  })

  it('capture uses current positions', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: true })
    e.connect('a', report({ time: 100 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 12 }), { align: false })
    e.captureOffset('f')
    expect(e.get('f')!.offset).toBeCloseTo(88)
  })

  it('nudge shifts the follower', () => {
    const e = syncedPair()
    e.nudge('f', 0.1)
    expect(e.get('f')!.offset).toBeCloseTo(30.1)
    expect(last('f')!.time).toBeCloseTo(69.9)
  })

  describe('offset edits while playing', () => {
    /** Synced pair playing for 2 s: anchor at 102 s, follower at 72 s. */
    function playingPair(follower: Partial<PlaybackReport> = {}) {
      const e = syncedPair()
      e.play()
      now += 2000
      e.onReport('a', report({ time: 102, paused: false }))
      e.onReport('f', report({ time: 72, paused: false, ...follower }))
      sent.length = 0
      return e
    }

    it('carry the follower there by a timed rate change, without a seek', () => {
      const e = playingPair()
      e.nudge('f', 0.1)
      const cmd = last('f')!
      expect(cmd.time).toBeUndefined()
      expect(cmd.rate).toBeCloseTo(1 - SYNC.chaseStrength)
      expect(cmd.rateFor).toBeCloseTo(0.1 / SYNC.chaseStrength * 1000)

      // On its way: left alone.
      now += 200
      sent.length = 0
      e.onReport('a', report({ time: 102.2, paused: false }))
      e.onReport('f', report({ time: 72.15, paused: false, rate: 1 - SYNC.chaseStrength }))
      expect(sent.filter(s => s.id === 'f')).toHaveLength(0)

      // There: nothing left to correct.
      now += 200 + SYNC.chaseSettleMs + 100
      e.onReport('a', report({ time: 103, paused: false }))
      e.onReport('f', report({ time: 72.9, paused: false }))
      expect(sent.filter(s => s.id === 'f')).toHaveLength(0)
    })

    it('a step during a chase carries the follower from where it is', () => {
      const e = playingPair()
      e.nudge('f', 0.1)
      now += 200
      e.onReport('a', report({ time: 102.2, paused: false }))
      e.onReport('f', report({ time: 72.15, paused: false, rate: 1 - SYNC.chaseStrength }))
      e.nudge('f', 0.1)
      // Target 102.2 - 30.2 = 72.0, 0.15 s behind where the follower is.
      const cmd = last('f')!
      expect(cmd.time).toBeUndefined()
      expect(cmd.rate).toBeCloseTo(1 - SYNC.chaseStrength)
      expect(cmd.rateFor).toBeCloseTo(0.15 / SYNC.chaseStrength * 1000)
    })

    it('speed the follower up when it is to be further on', () => {
      const e = playingPair()
      e.nudge('f', -0.5)
      expect(last('f')!.rate).toBeCloseTo(1 + SYNC.chaseStrength)
      expect(last('f')!.rateFor).toBeCloseTo(2000)
    })

    it('seek beyond the chase limit', () => {
      const e = playingPair()
      e.setOffset('f', 30 + SYNC.chaseMax + 0.5)
      expect(last('f')!.time).toBeCloseTo(102 - 31.5)
      expect(last('f')!.rateFor).toBeUndefined()
    })

    it('seek videos whose rate cannot be changed', () => {
      const e = playingPair({ rateLocked: true })
      e.nudge('f', 0.1)
      expect(last('f')!.time).toBeCloseTo(71.9)
      expect(last('f')!.rateFor).toBeUndefined()
    })

    it('capture aligns as usual', () => {
      const e = playingPair({ time: 72.1 })
      e.captureOffset('f')
      expect(e.get('f')!.offset).toBeCloseTo(29.9)
      expect(last('f')!.rateFor).toBeUndefined()
      expect(last('f')!.seekThreshold).toBe(0.25)
    })
  })

  it('clearing the offset detaches the follower', () => {
    const e = syncedPair()
    e.clearOffset('f')
    expect(e.get('f')!.offset).toBeNull()
    expect(e.status(e.get('f')!)).toBe('awaiting-offset')
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    expect(sent.filter(s => s.id === 'f')).toHaveLength(0)
  })

  it('auto-captures when an awaiting follower is started while the timeline plays', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 50, paused: false })
    e.connect('a', report({ time: 50, paused: false }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 0 }), { align: false })
    now += 2000
    e.onReport('a', report({ time: 52, paused: false }))
    e.onEvent('f', {
      kind: 'started',
      at: now,
      time: 0,
      rate: 1,
    })
    expect(e.get('f')!.offset).toBeCloseTo(52)
  })

  it('auto-captures when the timeline is started while an awaiting follower plays', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 10, paused: true })
    e.connect('a', report({ time: 10 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 3, paused: false }), { align: false })
    now += 1000
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 10,
      rate: 1,
    })
    e.onEvent('a', {
      kind: 'started',
      at: now + 100,
      time: 10,
      rate: 1,
    })
    // follower at 3 s + 1.1 s of playback
    expect(e.get('f')!.offset).toBeCloseTo(10 - 4.1)
  })

  it('does not auto-capture while the timeline is paused', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 10, paused: true })
    e.connect('a', report({ time: 10 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 0 }), { align: false })
    e.onEvent('f', {
      kind: 'started',
      at: now,
      time: 0,
      rate: 1,
    })
    expect(e.get('f')!.offset).toBeNull()
  })
})

describe('propagation', () => {
  it('play on the anchor starts followers at their offset position', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    expect(e.phase).toBe('playing')
    expect(last('f')).toMatchObject({ time: 70, paused: false })
    expect(last('a')).toBeUndefined()
  })

  it('pause on a follower pauses the anchor', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    now += 5000
    e.onEvent('f', {
      kind: 'pause',
      at: now,
      time: 75,
      rate: 1,
    })
    expect(e.phase).toBe('paused')
    expect(last('a')).toMatchObject({ time: 105, paused: true })
  })

  it('seek on a follower seeks the anchor', () => {
    const e = syncedPair()
    e.onEvent('f', {
      kind: 'seek',
      at: now,
      time: 200,
      rate: 1,
    })
    expect(last('a')).toMatchObject({ time: 230, paused: true })
  })

  it('rate change propagates', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'rate',
      at: now,
      time: 100,
      rate: 1.5,
    })
    expect(e.clock.rate).toBe(1.5)
    expect(last('f')).toMatchObject({ rate: 1.5 })
  })

  it('global play/pause drives everyone', () => {
    const e = syncedPair()
    e.play()
    expect(last('a')).toMatchObject({ time: 100, paused: false })
    expect(last('f')).toMatchObject({ time: 70, paused: false })
    now += 1000
    e.pause()
    expect(last('a')).toMatchObject({ time: 101, paused: true })
  })

  it('global seek moves everyone and keeps the play state', () => {
    const e = syncedPair()
    e.seek(300)
    expect(e.phase).toBe('paused')
    expect(e.timelineAt(now)).toBe(300)
    expect(last('a')).toMatchObject({ time: 300, paused: true })
    expect(last('f')).toMatchObject({ time: 270, paused: true })

    e.play()
    now += 2000
    e.seek(50)
    expect(e.phase).toBe('playing')
    expect(last('a')).toMatchObject({ time: 50, paused: false })
    expect(last('f')).toMatchObject({ time: 20, paused: false })
  })

  it('global rate change drives everyone from the current position', () => {
    const e = syncedPair()
    e.play()
    now += 4000
    e.setRate(2)
    expect(e.clock).toMatchObject({ time: 104, rate: 2 })
    expect(last('a')).toMatchObject({ rate: 2, baseRate: 2 })
    expect(last('f')).toMatchObject({ time: 74, rate: 2 })
    now += 1000
    expect(e.timelineAt(now)).toBe(106)
  })

  it('ignores global seeks and rates that make no sense', () => {
    const e = syncedPair()
    e.seek(Number.NaN)
    e.setRate(0)
    e.setRate(-1)
    expect(sent).toHaveLength(0)
    expect(e.clock).toMatchObject({ time: 100, rate: 1 })
  })
})

describe('paused followers', () => {
  /** The synced pair playing at timeline 102, with the follower paused apart from it. */
  function pausedFollower() {
    const e = syncedPair()
    e.play()
    now += 2000
    e.onReport('a', report({ time: 102, paused: false }))
    e.onReport('f', report({ time: 72, paused: false }))
    sent.length = 0
    e.setPaused('f', true)
    return e
  }

  it('pauses only the follower and keeps its offset', () => {
    const e = pausedFollower()
    expect(last('f')).toMatchObject({ paused: true })
    expect(last('f')!.time).toBeUndefined()
    expect(last('a')).toBeUndefined()
    expect(e.phase).toBe('playing')
    expect(e.get('f')!.offset).toBe(30)
    expect(e.status(e.get('f')!)).toBe('paused')
  })

  it('leaves the follower out of the timeline commands', () => {
    const e = pausedFollower()
    sent.length = 0
    e.seek(200)
    e.pause()
    e.play()
    e.setRate(1.5)
    expect(sent.filter(s => s.id === 'f')).toHaveLength(0)
    now += 5000
    e.onReport('f', report({ time: 72, paused: true }))
    e.tick()
    expect(sent.filter(s => s.id === 'f')).toHaveLength(0)
  })

  it('does not move the timeline on its own pauses and seeks', () => {
    const e = pausedFollower()
    e.onEvent('f', {
      kind: 'seek',
      at: now,
      time: 10,
      rate: 1,
    })
    e.onEvent('f', {
      kind: 'pause',
      at: now,
      time: 10,
      rate: 1,
    })
    expect(e.phase).toBe('playing')
    expect(e.timelineAt(now)).toBeCloseTo(102)
    expect(sent.filter(s => s.id === 'a')).toHaveLength(0)
  })

  it('does not hold the others back while it waits for data', () => {
    const e = pausedFollower()
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    now += SYNC.stallGraceMs
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    e.tick()
    expect(e.phase).toBe('playing')
  })

  it('resumes at the current timeline position', () => {
    const e = pausedFollower()
    now += 10_000
    e.setPaused('f', false)
    expect(e.status(e.get('f')!)).toBe('synced')
    expect(last('f')).toMatchObject({ time: 82, paused: false })
    expect(e.timelineAt(now)).toBeCloseTo(112)
  })

  it('resumes when played in its tab, without moving the timeline', () => {
    const e = pausedFollower()
    now += 10_000
    e.onEvent('f', {
      kind: 'play',
      at: now,
      time: 72,
      rate: 1,
    })
    expect(e.get('f')!.paused).toBeUndefined()
    expect(e.timelineAt(now)).toBeCloseTo(112)
    expect(last('f')).toMatchObject({ time: 82, paused: false })
  })

  it('played in its tab while the timeline is paused, starts the timeline where it is', () => {
    const e = pausedFollower()
    e.pause()
    now += 10_000
    sent.length = 0
    e.onEvent('f', {
      kind: 'play',
      at: now,
      time: 72,
      rate: 1,
    })
    expect(e.phase).toBe('playing')
    expect(e.timelineAt(now)).toBeCloseTo(102)
    expect(last('a')).toMatchObject({ time: 102, paused: false })
    expect(last('f')).toMatchObject({ time: 72, paused: false })
  })

  it('stays paused when its offset changes or it reconnects', () => {
    const e = pausedFollower()
    sent.length = 0
    e.nudge('f', 1)
    e.disconnect('f')
    e.connect('f', report({ time: 72 }))
    expect(sent).toHaveLength(0)
    expect(e.get('f')!.offset).toBe(31)
    expect(e.status(e.get('f')!)).toBe('paused')
  })

  it('is no longer paused once its offset is cleared', () => {
    const e = pausedFollower()
    e.clearOffset('f')
    expect(e.get('f')!.paused).toBeUndefined()
    expect(e.status(e.get('f')!)).toBe('awaiting-offset')
  })

  it('pauses neither the main video nor videos awaiting their offset', () => {
    const e = syncedPair()
    e.addFollower(record('g'))
    e.connect('g', report(), { align: false })
    e.setPaused('a', true)
    e.setPaused('g', true)
    expect(e.status(e.get('a')!)).not.toBe('paused')
    expect(e.status(e.get('g')!)).toBe('awaiting-offset')
    expect(sent).toHaveLength(0)
  })
})

describe('drift correction', () => {
  function playing() {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    now += SYNC.settleMs + 100
    e.onReport('a', report({ time: 100 + (SYNC.settleMs + 100) / 1000, paused: false }))
    sent.length = 0
    return e
  }

  it('speeds up a lagging follower', () => {
    const e = playing()
    const expected = 70 + (SYNC.settleMs + 100) / 1000
    e.onReport('f', report({ time: expected - 0.1, paused: false }))
    expect(last('f')!.rate).toBeGreaterThan(1)
    expect(last('f')!.time).toBeUndefined()
  })

  it('slows down a leading follower', () => {
    const e = playing()
    const expected = 70 + (SYNC.settleMs + 100) / 1000
    e.onReport('f', report({ time: expected + 0.2, paused: false }))
    expect(last('f')!.rate).toBeLessThan(1)
  })

  it('re-seeks on large drift', () => {
    const e = playing()
    const expected = 70 + (SYNC.settleMs + 100) / 1000
    e.onReport('f', report({ time: expected + 3, paused: false }))
    expect(last('f')!.time).toBeCloseTo(expected)
  })

  it('ignores small drift', () => {
    const e = playing()
    const expected = 70 + (SYNC.settleMs + 100) / 1000
    e.onReport('f', report({ time: expected + 0.01, paused: false }))
    expect(last('f')).toBeUndefined()
  })

  it('keeps the rate of videos that play together, but tell their times in steps (Firefox)', () => {
    /** Commands within a minute, the follower 25 ms behind, with times read like the content script does. */
    const commands = (tell: (clock: PlaybackClock, time: number) => number) => {
      const e = playing()
      const from = now
      const clocks = [
        new PlaybackClock(),
        new PlaybackClock(),
      ]
      const stepped = (time: number) => Math.floor(time / 0.04) * 0.04
      for (; now < from + 60_000; now += 253) {
        const time = 100 + (SYNC.settleMs + 100 + now - from) / 1000
        const [main, synced] = [
          tell(clocks[0]!, stepped(time)),
          tell(clocks[1]!, stepped(time - 30 - 0.025)),
        ]
        // They have been read since they were told to play.
        if (now < from + 2000)
          continue
        e.onReport('a', report({ time: main, paused: false }))
        e.onReport('f', report({ time: synced, paused: false }))
      }
      return sent.length
    }
    expect(commands((_, time) => time)).toBeGreaterThan(0)
    expect(commands((clock, time) => clock.read(time, now, 1))).toBe(0)
  })

  it('seeks rate-locked videos earlier', () => {
    const e = playing()
    const expected = 70 + (SYNC.settleMs + 100) / 1000
    e.onReport('f', report({ time: expected + 0.5, paused: false, rateLocked: true }))
    expect(last('f')!.time).toBeCloseTo(expected)
  })

  it('resumes a follower that stays paused while the timeline plays', () => {
    const e = playing()
    e.onReport('f', report({ time: 71, paused: true }))
    expect(last('f')).toBeUndefined()
    now += SYNC.mismatchGraceMs + 10
    e.onReport('f', report({ time: 71, paused: true }))
    expect(last('f')).toMatchObject({ paused: false })
  })
})

describe('buffering barrier', () => {
  function playing() {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    now += 2000
    e.onReport('a', report({ time: 102, paused: false }))
    e.onReport('f', report({ time: 72, paused: false }))
    sent.length = 0
    return e
  }

  it('pauses everyone when a video keeps waiting and resumes when all are ready', () => {
    const e = playing()
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    expect(e.phase).toBe('playing')
    now += SYNC.stallGraceMs
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    expect(e.phase).toBe('buffering')
    // frozen at the stalled follower's position
    expect(e.clock.time).toBeCloseTo(102)
    expect(last('a')).toMatchObject({ paused: true, time: 102 })
    expect(last('f')).toMatchObject({ paused: true, time: 72 })

    e.onReport('a', report({ time: 102, paused: true }))
    e.onReport('f', report({ time: 72, paused: true, readyState: 2 }))
    e.tick()
    expect(e.phase).toBe('buffering')
    expect(e.status(e.get('f')!)).toBe('buffering')

    e.onReport('f', report({ time: 72, paused: true, readyState: 4 }))
    now += 10
    e.tick()
    expect(e.phase).toBe('playing')
    expect(last('a')).toMatchObject({ paused: false, time: 102 })
    expect(last('f')).toMatchObject({ paused: false, time: 72 })
  })

  it('takes where a video lands beside the barrier\'s position, rather than sending it there over and over', () => {
    const e = playing()
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    now += SYNC.stallGraceMs
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    expect(e.phase).toBe('buffering')
    expect(last('f')).toMatchObject({ paused: true, time: 72 })
    // Its player seeks to keyframes: it lands 0.6 s further, every time.
    e.onReport('a', report({ time: 102, paused: true }))
    e.onReport('f', report({ time: 72.6, paused: true }))
    sent.length = 0
    now += 500
    e.tick()
    expect(e.phase).toBe('buffering')
    now += SYNC.resendMs
    e.onReport('f', report({ time: 72.6, paused: true }))
    e.tick()
    expect(sent.filter(s => s.id === 'f' && s.command.time === 72 && s.command.paused)).toHaveLength(0)
    expect(e.phase).toBe('playing')
  })

  it('sends a video that lands far from the barrier\'s position there again', () => {
    const e = playing()
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    now += SYNC.stallGraceMs
    e.onReport('f', report({
      time: 72,
      paused: false,
      waiting: true,
      readyState: 2,
    }))
    e.onReport('a', report({ time: 102, paused: true }))
    e.onReport('f', report({ time: 80, paused: true }))
    sent.length = 0
    now += SYNC.resendMs + 1
    e.tick()
    expect(e.phase).toBe('buffering')
    expect(last('f')).toMatchObject({ paused: true, time: 72 })
  })

  it('short waits do not trigger the barrier', () => {
    const e = playing()
    e.onReport('f', report({ time: 72, paused: false, waiting: true }))
    now += 100
    e.onReport('f', report({ time: 72.1, paused: false }))
    now += SYNC.stallGraceMs
    e.tick()
    expect(e.phase).toBe('playing')
  })

  it('an interruption (ad) pauses others without commanding the interrupted video', () => {
    const e = playing()
    e.onReport('a', report({
      time: 5,
      paused: false,
      duration: 30,
      interrupted: true,
    }))
    expect(e.phase).toBe('buffering')
    expect(last('a')).toBeUndefined()
    expect(last('f')).toMatchObject({ paused: true })
    expect(e.status(e.get('a')!)).toBe('interrupted')

    e.onReport('f', report({ time: 72, paused: true }))
    e.tick()
    expect(e.phase).toBe('buffering')

    // ad over: anchor back at its position, still playing
    e.onReport('a', report({ time: 102, paused: false }))
    e.tick()
    expect(last('a')).toMatchObject({ paused: true })
    e.onReport('a', report({ time: 102, paused: true }))
    e.tick()
    expect(e.phase).toBe('playing')
  })

  it('disconnected videos do not block playback', () => {
    const e = playing()
    e.disconnect('f')
    e.onReport('a', report({ time: 102, paused: false, waiting: true }))
    now += SYNC.stallGraceMs
    e.tick()
    expect(e.phase).toBe('playing')
  })
})

describe('ranges', () => {
  it('holds a follower before its start and starts it when reached', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 10, paused: true })
    e.connect('a', report({ time: 10 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 0 }), { align: false })
    e.setOffset('f', 12)
    expect(last('f')).toMatchObject({ time: 0, paused: true })
    expect(e.status(e.get('f')!)).toBe('out-of-range')

    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 10,
      rate: 1,
    })
    expect(last('f')).toMatchObject({ time: 0, paused: true })
    now += 2100
    e.onReport('f', report({ time: 0, paused: true }))
    e.tick()
    expect(last('f')).toMatchObject({ paused: false })
    expect(last('f')!.time).toBeCloseTo(0.1)
  })

  it('negative offsets hold the anchor until the timeline reaches it', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 0, paused: true })
    e.connect('a', report({ time: 0 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 0 }), { align: false })
    e.setOffset('f', -5)
    // follower must be at 5 s when the anchor is at 0
    expect(last('f')).toMatchObject({ time: 5 })
    e.onEvent('f', {
      kind: 'seek',
      at: now,
      time: 2,
      rate: 1,
    })
    expect(e.clock.time).toBeCloseTo(-3)
    expect(last('a')).toMatchObject({ time: 0, paused: true })
    expect(e.status(e.get('a')!)).toBe('out-of-range')

    e.onEvent('f', {
      kind: 'play',
      at: now,
      time: 2,
      rate: 1,
    })
    expect(last('a')).toMatchObject({ paused: true })
    now += 3100
    e.onReport('a', report({ time: 0, paused: true }))
    e.tick()
    expect(last('a')).toMatchObject({ paused: false })
  })

  it('holds a follower at its end', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'seek',
      at: now,
      time: 700,
      rate: 1,
    })
    expect(last('f')).toMatchObject({ paused: true })
    expect(last('f')!.time).toBeCloseTo(600 - SYNC.endMargin)
  })

  it('holds a video that ends before the timeline does short of its end', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 598,
      rate: 1,
    })
    // The main video ends at 600, the synced one at 630 on the timeline.
    expect(last('f')).toMatchObject({ paused: false, holdAt: null })
    expect(e.holdPoint(e.get('a')!)).toBe(600 - SYNC.holdMargin)
    e.onReport('a', report({ time: 598, paused: false }))
    e.onReport('f', report({ time: 568, paused: false }))
    e.tick()
    // Played in its tab, it learns where to hold on the next tick.
    expect(sent.filter(s => s.id === 'a').map(s => s.command)).toEqual([
      { at: now, holdAt: 600 - SYNC.holdMargin },
    ])

    // Paused by its tab at the hold point: finished, not played again.
    now += 1600
    e.onReport('a', report({ time: 600 - SYNC.holdMargin, paused: true }))
    e.onReport('f', report({ time: 569.6, paused: false }))
    expect(e.status(e.get('a')!)).toBe('finished')
    now += 1000
    e.onReport('a', report({ time: 600 - SYNC.holdMargin, paused: true }))
    e.tick()
    now += 1000
    e.tick()
    expect(e.phase).toBe('playing')
    expect(sent.filter(s => s.id === 'a' && s.command.paused === false)).toHaveLength(0)

    // Jumped past: held at the same point.
    e.onEvent('f', {
      kind: 'seek',
      at: now,
      time: 590,
      rate: 1,
    })
    expect(last('a')).toMatchObject({ time: 600 - SYNC.holdMargin, paused: true, holdAt: 600 - SYNC.holdMargin })
  })

  it('sends a new hold point when the end of the timeline moves', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 300,
      rate: 1,
    })
    e.onReport('a', report({ time: 300, paused: false }))
    e.onReport('f', report({ time: 270, paused: false }))
    e.tick()
    expect(last('a')).toMatchObject({ holdAt: 600 - SYNC.holdMargin })
    sent.length = 0
    e.tick()
    expect(sent).toHaveLength(0)

    // The synced video now ends first.
    e.setOffset('f', -30)
    expect(last('f')).toMatchObject({ holdAt: 600 - SYNC.holdMargin })
    e.tick()
    expect(last('a')).toEqual({ at: now, holdAt: null })

    // Detached from the timeline: it may play to its end.
    e.clearOffset('f')
    expect(last('f')).toMatchObject({ holdAt: null })
  })

  it('does not hold a video whose end is unknown or the only one', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: false })
    e.connect('a', report({ time: 100, paused: false }))
    expect(last('a')).toMatchObject({ holdAt: null })
    e.addFollower(record('f', 0))
    e.connect('f', report({ time: 70, duration: -1 }), { align: false })
    e.setOffset('f', 30)
    expect(last('f')).toMatchObject({ holdAt: null })
    e.tick()
    // A video of unknown end counts as longer.
    expect(last('a')).toMatchObject({ holdAt: 600 - SYNC.holdMargin })
  })

  it('lets the video the timeline ends with play to its end', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: true })
    e.connect('a', report({ time: 100 }), { align: false })
    e.addFollower(record('f', 500))
    e.connect('f', report({ time: 70, duration: 500 }), { align: false })
    e.setOffset('f', 30)
    sent.length = 0
    e.onEvent('a', {
      kind: 'seek',
      at: now,
      time: 599,
      rate: 1,
    })
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 599,
      rate: 1,
    })
    now += 900
    e.onReport('a', report({ time: 599.9, paused: false }))
    e.onReport('f', report({ time: 500 - SYNC.holdMargin, paused: true, duration: 500 }))
    expect(e.holdPoint(e.get('a')!)).toBeNull()
    sent.length = 0
    now += 50
    e.tick()
    expect(e.status(e.get('a')!)).toBe('synced')
    expect(sent.filter(s => s.id === 'a').map(s => s.command)).toEqual([
      { at: now, holdAt: null },
    ])
    sent.length = 0

    // ended naturally: not rewound when the timeline is paused
    now += 100
    e.onReport('a', report({ time: 600, paused: true, ended: true }))
    e.tick()
    expect(e.status(e.get('a')!)).toBe('finished')
    e.pause()
    expect(sent.filter(s => s.id === 'a')).toHaveLength(0)
  })

  it('keeps the timeline running while a longer video still plays', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 599,
      rate: 1,
    })
    now += 1500
    e.onReport('a', report({ time: 600, paused: true, ended: true }))
    e.tick()
    expect(e.phase).toBe('playing')
    expect(e.finished).toBe(false)
    expect(e.status(e.get('a')!)).toBe('finished')
    expect(e.status(e.get('f')!)).toBe('synced')
  })

  it('stops the timeline once every video has finished and plays again from the start', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 599, paused: false })
    e.connect('a', report({ time: 599, paused: false }), { align: false })
    e.addFollower(record('f', 500))
    e.connect('f', report({
      time: 500,
      paused: true,
      ended: true,
      duration: 500,
    }), { align: false })
    e.setOffset('f', -50)
    expect(e.end()).toBe(600)

    now += 1500
    e.onReport('a', report({ time: 600, paused: true, ended: true }))
    e.tick()
    expect(e.phase).toBe('paused')
    expect(e.finished).toBe(true)
    now += 5000
    expect(e.timelineAt(now)).toBe(600)

    sent.length = 0
    e.play()
    expect(e.phase).toBe('playing')
    expect(e.timelineAt(now)).toBe(-50)
    expect(last('f')).toMatchObject({ time: 0, paused: false })
    expect(last('a')).toMatchObject({ time: 0, paused: true })
  })

  it('never finishes while a duration is unknown', () => {
    const e = makeEngine()
    e.setAnchor(record('a', -1), { time: 10_000, paused: false })
    e.connect('a', report({ time: 10_000, paused: false, duration: -1 }), { align: false })
    now += 1000
    e.tick()
    expect(e.end()).toBeNull()
    expect(e.phase).toBe('playing')
  })
})

describe('connection', () => {
  it('aligns a reconnected participant', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    e.disconnect('f')
    expect(e.status(e.get('f')!)).toBe('disconnected')
    now += 10_000
    e.connect('f', report({ time: 0 }))
    expect(last('f')).toMatchObject({ paused: false })
    expect(last('f')!.time).toBeCloseTo(80)
  })

  it('marks silent participants disconnected', () => {
    const e = syncedPair()
    e.onReport('f', report({ time: 70 }))
    now += SYNC.staleMs + 1
    e.tick()
    expect(e.isConnected('f')).toBe(false)
  })
})

describe('ads that start with the video', () => {
  const ad = (over: Partial<PlaybackReport> = {}) => report({
    interrupted: true,
    resumes: true,
    ...over,
  })

  it('an ad that paused the video before it could be told lets everyone play on afterwards', () => {
    const e = syncedPair()
    e.play()
    now += 1000
    // The player pauses the content for its ad, whose label and element follow a moment later.
    e.onEvent('f', {
      kind: 'pause',
      at: now,
      time: 71,
      rate: 1,
    })
    expect(e.phase).toBe('paused')
    e.onReport('f', report({ time: 71 }))
    e.onReport('a', report({ time: 101 }))
    now += 800
    e.onReport('f', ad({ time: 71 }))
    expect(e.phase).toBe('buffering')
    now += 5000
    e.onReport('a', report({ time: 101 }))
    e.onReport('f', report({ time: 71 }))
    e.tick()
    expect(e.phase).toBe('playing')
    expect(last('a')).toMatchObject({ paused: false })
    expect(last('f')).toMatchObject({ paused: false })
  })

  it('an ad that came up because the video was paused changes nothing', () => {
    const e = syncedPair()
    e.onReport('f', report({ time: 70, interrupted: true }))
    expect(e.phase).toBe('paused')
  })

  it('a pause during the ad stays one, also when the player starts the video afterwards', () => {
    const e = syncedPair()
    e.onReport('f', ad({ time: 70 }))
    expect(e.phase).toBe('buffering')
    e.pause()
    e.onReport('f', ad({ time: 70 }))
    expect(e.phase).toBe('paused')
    sent.length = 0
    e.onReport('f', report({ time: 70.4, paused: false }))
    expect(e.phase).toBe('paused')
    expect(last('f')).toMatchObject({ time: 70, paused: true })
  })

  it('a video connected during its ad doesn\'t start the others', () => {
    const e = syncedPair()
    e.disconnect('f')
    e.connect('f', ad({ time: 0 }))
    e.onReport('f', ad({ time: 0 }))
    expect(e.phase).toBe('paused')
  })

  it('a main video added during its ad plays on from there, without a pause', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), ad({ time: 0 }))
    e.connect('a', ad({ time: 0 }), { align: false })
    expect(e.phase).toBe('buffering')
    now += 10_000
    e.tick()
    expect(e.phase).toBe('buffering')
    e.onReport('a', report({ time: 0.3, paused: false }))
    e.tick()
    expect(e.phase).toBe('playing')
    expect(e.timelineAt(now)).toBeCloseTo(0.3)
    expect(sent).toEqual([])
  })

  it('the ad of a main video alone doesn\'t move the timeline', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 50, paused: false })
    e.connect('a', report({ time: 50, paused: false }), { align: false })
    e.onReport('a', ad({ time: 50 }))
    now += 20_000
    expect(e.timelineAt(now)).toBeCloseTo(50)
    e.onReport('a', report({ time: 50.2, paused: false }))
    e.tick()
    expect(e.phase).toBe('playing')
    expect(e.timelineAt(now)).toBeCloseTo(50.2)
    expect(sent).toEqual([])
  })

  it('a start told as the ad ends counts, though the last report was of the ad', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), ad({ time: 0 }))
    e.connect('a', ad({ time: 0 }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', report({ time: 12, paused: false }), { align: false })
    e.onEvent('a', {
      kind: 'started',
      at: now,
      time: 0.1,
      rate: 1,
    })
    expect(e.phase).toBe('playing')
    // As when the main video is played while the other one plays already.
    expect(e.get('f')!.offset).toBeCloseTo(-11.9)
  })

  it('an awaiting video started behind an ad gets its start time once it plays', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: false })
    e.connect('a', report({ time: 100, paused: false }), { align: false })
    e.addFollower(record('f'))
    e.connect('f', ad({ time: 0 }))
    now += 15_000
    e.onReport('a', report({ time: 115, paused: false }))
    e.onEvent('f', {
      kind: 'started',
      at: now,
      time: 0,
      rate: 1,
    })
    expect(e.get('f')!.offset).toBeCloseTo(115)
  })
})

describe('long interruptions', () => {
  it('stop holding back the others after a while', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    e.onReport('f', report({
      time: 70,
      paused: false,
      duration: 20,
      interrupted: true,
    }))
    expect(e.phase).toBe('buffering')
    e.onReport('a', report({ time: 100, paused: true }))
    now += SYNC.maxInterruptionMs + 1
    e.onReport('f', report({
      time: 10,
      paused: false,
      duration: 20,
      interrupted: true,
    }))
    e.tick()
    expect(e.phase).toBe('playing')
  })
})

describe('pages that pause their video with their tab', () => {
  const event = (kind: 'pause' | 'play', time: number, byTab: boolean) => ({
    kind,
    at: now,
    time,
    rate: 1,
    byTab,
  })

  it('are played again when left, without stopping the others', () => {
    const e = syncedPair()
    e.play()
    now += 1000
    sent.length = 0
    e.onEvent('a', event('pause', 101, true))
    expect(e.phase).toBe('playing')
    expect(last('a')).toMatchObject({ time: 101, paused: false })
    expect(last('f')).toBeUndefined()
    // The user's own, as ever.
    e.onEvent('a', event('pause', 101, false))
    expect(e.phase).toBe('paused')
  })

  it('are played again at once after any other command, as waiting would take a seek, which gets them paused', () => {
    const e = syncedPair()
    e.play()
    now += 5000
    // Its speed is corrected, and it is paused just then.
    e.onReport('a', report({ time: 105, paused: false }))
    e.onReport('f', report({ time: 74.8, paused: false }))
    expect(last('f')!.rate).toBeGreaterThan(1)
    now += 300
    sent.length = 0
    e.onEvent('f', event('pause', 75.1, true))
    expect(last('f')).toMatchObject({ paused: false })

    // Sent elsewhere, and paused for it.
    now += 5000
    e.seek(200)
    now += 40
    sent.length = 0
    e.onEvent('f', event('pause', 170, true))
    expect(last('f')).toMatchObject({ paused: false })
  })

  it('are asked again a while later if they refuse', () => {
    const e = syncedPair()
    e.play()
    now += 1000
    sent.length = 0
    e.onEvent('f', event('pause', 71, true))
    expect(sent).toHaveLength(1)
    now += 60
    e.onEvent('f', event('pause', 71, true))
    for (let i = 0; i < 7; i++) {
      now += 200
      e.onReport('a', report({ time: 101.06 + (i + 1) * 0.2, paused: false }))
      e.onReport('f', report({ time: 71, paused: true }))
    }
    expect(sent).toHaveLength(1)
    now += 200
    e.onReport('f', report({ time: 71, paused: true }))
    expect(sent).toHaveLength(2)
    expect(last('f')).toMatchObject({ paused: false })
    expect(e.phase).toBe('playing')
  })

  it('stay paused when looked at', () => {
    const e = syncedPair()
    e.onEvent('f', event('play', 70, true))
    expect(e.phase).toBe('paused')
    expect(last('f')).toMatchObject({ time: 70, paused: true })
    e.onEvent('f', event('play', 70, false))
    expect(e.phase).toBe('playing')
  })

  it('do as they like while their video is the only one', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 50, paused: false })
    e.connect('a', report({ time: 50, paused: false }), { align: false })
    e.onEvent('a', event('pause', 50, true))
    expect(e.phase).toBe('paused')
    e.onEvent('a', event('play', 50, true))
    expect(e.phase).toBe('playing')
  })
})

describe('players that put their video elsewhere as they start up', () => {
  /** Both playing at 105 s of the timeline, `id` about to be put elsewhere by its page. */
  function playing() {
    const e = syncedPair()
    e.play()
    now += 5000
    e.onReport('a', report({ time: 105, paused: false }))
    e.onReport('f', report({ time: 75, paused: false }))
    sent.length = 0
    return e
  }

  it('don\'t move the others, the main video neither: it is sent back', () => {
    const e = playing()
    e.onReport('a', report({
      time: 400,
      paused: false,
      seeking: true,
      strayed: true,
    }))
    now += 200
    e.onReport('a', report({ time: 400.1, paused: false, strayed: true }))
    e.onReport('f', report({ time: 75.2, paused: false }))
    expect(e.timelineAt(now)).toBeCloseTo(105.2)
    expect(last('a')).toMatchObject({ time: 105.2, paused: false })
    expect(last('f')).toBeUndefined()
    // Back where it was, the timeline follows it again.
    now += 1000
    e.onReport('a', report({ time: 106, paused: false }))
    expect(e.timelineAt(now)).toBeCloseTo(106)
  })

  it('don\'t take the others along when they play their video from there', () => {
    const e = playing()
    e.onReport('a', report({ time: 400, paused: false, strayed: true }))
    e.onEvent('a', {
      kind: 'started',
      at: now,
      time: 400,
      rate: 1,
    })
    expect(e.timelineAt(now)).toBeCloseTo(105)
  })

  it('join the others when paused there, but take them along once the user moves the video', () => {
    const e = playing()
    e.onReport('a', report({ time: 400, paused: false, strayed: true }))
    e.onEvent('a', {
      kind: 'pause',
      at: now,
      time: 400,
      rate: 1,
    })
    expect(e.phase).toBe('paused')
    expect(e.timelineAt(now)).toBeCloseTo(105)
    expect(last('a')).toMatchObject({ time: 105, paused: true })
    expect(last('f')).toMatchObject({ time: 75, paused: true })
    e.onEvent('a', {
      kind: 'seek',
      at: now,
      time: 200,
      rate: 1,
    })
    expect(e.timelineAt(now)).toBeCloseTo(200)
  })

  it('don\'t move the others before the command that sends their video there arrived', () => {
    const early = (kind: 'seek' | 'play', time: number) => ({
      kind,
      at: now,
      time,
      rate: 1,
      early: true,
    })
    const e = playing()
    e.disconnect('a')
    now += 1000
    e.onReport('f', report({ time: 76, paused: false }))
    e.connect('a', report({ time: 0 }))
    expect(last('a')).toMatchObject({ time: 106, paused: false })
    e.onEvent('a', early('seek', 400))
    e.onReport('a', report({ time: 400, paused: false, strayed: true }))
    expect(e.timelineAt(now)).toBeCloseTo(106)
    expect(last('f')).toBeUndefined()

    e.pause()
    e.disconnect('f')
    e.connect('f', report({ time: 0 }))
    e.onEvent('f', early('play', 0))
    expect(e.phase).toBe('paused')
  })

  it('lead the way as ever where Unison told them nothing yet', () => {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 0, paused: true })
    e.connect('a', report({ time: 0 }), { align: false })
    e.onEvent('a', {
      kind: 'seek',
      at: now,
      time: 45,
      rate: 1,
      early: true,
    })
    e.onReport('a', report({ time: 45, strayed: true }))
    expect(e.timelineAt(now)).toBeCloseTo(45)
  })

  it('don\'t take the others along from behind an ad they were connected during', () => {
    for (const first of ['report', 'event']) {
      const e = playing()
      e.disconnect('a')
      now += 2000
      e.onReport('f', report({ time: 77, paused: false }))
      // Its page shows an ad before the video, which Unison can't send anywhere meanwhile.
      e.connect('a', report({ time: 0, interrupted: true }))
      expect(last('a')).toBeUndefined()
      now += 500
      const started = report({ time: 0.1, paused: false })
      if (first === 'event') {
        e.onEvent('a', {
          kind: 'started',
          at: now,
          time: 0.1,
          rate: 1,
        })
      }
      e.onReport('a', started)
      expect(e.timelineAt(now)).toBeCloseTo(107.5)
      expect(last('a')).toMatchObject({ time: 107.5, paused: false })
      expect(last('f')).toBeUndefined()
    }
  })

  it.each(['a', 'f'])('don\'t make the others wait for data at their place (%s)', (id) => {
    const e = playing()
    const stalled = () => report({
      time: 0,
      paused: false,
      seeking: true,
      waiting: true,
      readyState: 1,
      strayed: true,
    })
    e.onReport(id, stalled())
    now += 500
    e.onReport(id, stalled())
    expect(e.phase).toBe('buffering')
    expect(e.timelineAt(now)).toBeCloseTo(105.5)
    expect(last(id)).toMatchObject({
      time: id === 'a'
        ? 105.5
        : 75.5,
      paused: true,
    })
  })
})

describe('joining', () => {
  it('play on a lagging video while the timeline runs only aligns that video', () => {
    const e = syncedPair()
    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    now += 5000
    sent.length = 0
    e.onEvent('f', {
      kind: 'play',
      at: now,
      time: 70,
      rate: 1,
    })
    expect(e.timelineAt(now)).toBeCloseTo(105)
    expect(last('a')).toBeUndefined()
    expect(last('f')).toMatchObject({ time: 75, paused: false })
  })
})

describe('a main video joining the others', () => {
  it('goes to where they are once it is clicked for, instead of taking them back', () => {
    const e = syncedPair()
    e.play()
    e.onReport('a', report({ time: 100, blocked: true }))
    for (let i = 0; i < 10; i++) {
      now += 1000
      e.onReport('f', report({ time: 71 + i, paused: false }))
    }
    expect(e.timelineAt(now)).toBeCloseTo(110)

    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    expect(last('a')).toMatchObject({ time: 110, paused: false })
    // Told before its seek.
    e.onReport('a', report({ time: 100, paused: false }))
    expect(e.timelineAt(now)).toBeCloseTo(110)
    e.onEvent('a', {
      kind: 'started',
      at: now,
      time: 100,
      rate: 1,
    })
    expect(e.timelineAt(now)).toBeCloseTo(110)
    now += 300
    e.onReport('a', report({ time: 110.2, paused: false }))
    expect(e.timelineAt(now)).toBeCloseTo(110.2)
  })
})

describe('no video to play the timeline', () => {
  /** The main video plays at 100 s. */
  function playing() {
    const e = makeEngine()
    e.setAnchor(record('a'), { time: 100, paused: false })
    e.connect('a', report({ time: 100, paused: false }), { align: false })
    sent.length = 0
    return e
  }

  it('stands still while the only video is gone, and goes on from there with it', () => {
    const e = playing()
    now += 1000
    e.disconnect('a')
    expect(e.waiting).toBe(true)
    now += 20_000
    e.tick()
    expect(e.phase).toBe('playing')
    expect(e.timelineAt(now)).toBeCloseTo(101)

    e.connect('a', report({ time: 0 }))
    expect(e.waiting).toBe(false)
    expect(last('a')).toMatchObject({ time: 101, paused: false })
    now += 500
    expect(e.timelineAt(now)).toBeCloseTo(101.5)
  })

  it('stands still until a video that needs a click gets it', () => {
    const e = playing()
    // It is still meant to play while its player settles.
    e.onReport('a', report({ time: 100, paused: false, blocked: true }))
    now += 5000
    e.onReport('a', report({ time: 100, blocked: true }))
    now += 5000
    e.tick()
    expect(e.status(e.get('a')!)).toBe('blocked')
    expect(e.timelineAt(now)).toBeCloseTo(100)

    e.onEvent('a', {
      kind: 'play',
      at: now,
      time: 100,
      rate: 1,
    })
    e.onReport('a', report({ time: 100, paused: false }))
    now += 1000
    expect(e.waiting).toBe(false)
    expect(e.timelineAt(now)).toBeCloseTo(101)
  })

  it('goes on with another video, and through a stretch without any', () => {
    const e = syncedPair()
    e.play()
    e.onReport('a', report({ time: 100, paused: false }))
    e.onReport('f', report({ time: 70, paused: false }))
    e.disconnect('a')
    now += 1000
    e.tick()
    expect(e.waiting).toBe(false)
    expect(e.timelineAt(now)).toBeCloseTo(101)

    // The follower starts at 30 s: nothing is to play at -5 s.
    e.seek(-5)
    now += 1000
    e.tick()
    expect(e.waiting).toBe(false)
    expect(e.timelineAt(now)).toBeCloseTo(-4)
  })

  it('can be moved, paused and played meanwhile', () => {
    const e = playing()
    e.disconnect('a')
    e.seek(200)
    now += 1000
    expect(e.timelineAt(now)).toBe(200)
    e.pause()
    e.tick()
    expect(e.waiting).toBe(false)
    e.play()
    e.tick()
    now += 1000
    e.tick()
    expect(e.waiting).toBe(true)
    expect(e.timelineAt(now)).toBeCloseTo(200)
  })
})
