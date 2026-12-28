import type { SessionRecord } from '@/core/types'
import { browser } from 'wxt/browser'
import { emptySession } from '@/core/sync/engine'

const KEY = 'unison:session'

interface Stored {
  session: SessionRecord
  savedAt: number
}

export async function loadSession(): Promise<Stored | null> {
  const data = await browser.storage.local.get(KEY)
  const stored = data[KEY] as Stored | undefined
  if (!stored?.session?.participants)
    return null
  return stored
}

export async function saveSession(session: SessionRecord): Promise<void> {
  const value: Stored = {
    session,
    savedAt: Date.now(),
  }
  await browser.storage.local.set({ [KEY]: value })
}

/** Session state after the browser was closed: nothing is bound, playback is paused where it stopped. */
export function restoreAfterRestart(stored: Stored | null): SessionRecord {
  if (!stored)
    return emptySession(Date.now())
  const { session, savedAt } = stored
  const { clock } = session
  const time = session.phase === 'playing'
    ? clock.time + ((savedAt - clock.wall) / 1000) * clock.rate
    : clock.time
  return {
    participants: session.participants.map(p => ({ ...p, tabId: null, candidateId: null })),
    phase: 'paused',
    clock: {
      time,
      wall: Date.now(),
      rate: clock.rate,
    },
  }
}
