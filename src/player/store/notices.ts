import type { MirrorIssue, ParticipantView } from '@/core/protocol'
import type { ParticipantStatus } from '@/core/types'
import type { Mirror } from '@/player/pictures/mirror'

/** Statuses of videos that neither drive nor follow the timeline. Buffering and interrupted videos hold it back. */
const INACTIVE = new Set<ParticipantStatus>([
  'disconnected',
  'awaiting-offset',
  'paused',
  'out-of-range',
  'finished',
])

export function isInactive(status: ParticipantStatus): boolean {
  return INACTIVE.has(status)
}

/** What keeps the picture of a video from showing in the player: its tile shows a notice instead. */
export type TileNotice = MirrorIssue | 'closed' | 'reconnecting' | 'blocked' | 'frozen' | 'connecting'

/** The notice of a video's tile, null while it shows its picture. `embedded`: the page player shows its element. */
export function tileNotice(p: ParticipantView, mirror: Mirror | undefined, embedded: boolean): TileNotice | null {
  if (p.status === 'disconnected') {
    return p.tabId === null
      ? 'closed'
      : 'reconnecting'
  }
  if (!embedded && mirror?.issue)
    return mirror.issue
  // Not played by the browser until clicked for: there may be no picture to connect to before.
  if (p.status === 'blocked')
    return 'blocked'
  if (embedded)
    return null
  if (mirror?.frozen)
    return 'frozen'
  if (!mirror?.stream)
    return 'connecting'
  return null
}
