import type { ApplyCommand, Candidate, ParticipantStatus, Phase, PlaybackReport, Role, UserEvent } from './types'

// ------------------------------------------------------ content -> background

export type ContentMessage
  = | { type: 'candidates', candidates: Candidate[], bound: { participantId: string, candidateId: string } | null }
    | { type: 'report', participantId: string, report: PlaybackReport }
    | { type: 'event', participantId: string, event: UserEvent, report: PlaybackReport }
    | { type: 'unbound', participantId: string }
    | { type: 'bye' }

// ------------------------------------------------------ background -> content

export type BackgroundMessage
  = | { type: 'bind', participantId: string, candidateId: string }
    | { type: 'unbind', participantId: string }
    | { type: 'apply', participantId: string, command: ApplyCommand }
    | { type: 'poll', participantId: string }
    | { type: 'highlight', candidateId: string | null }
    | { type: 'rescan' }

export type BindResponse = { ok: true, report: PlaybackReport } | { ok: false }
export type PollResponse = { ok: true, report: PlaybackReport } | { ok: false }

// ----------------------------------------------------------- UI <-> background

export const UI_PORT = 'unison-ui'

export interface CandidateView extends Candidate {
  tabId: number
  frameId: number
  candidateId: string
}

export interface ParticipantView {
  id: string
  role: Role
  title: string
  url: string
  favIconUrl?: string
  tabId: number | null
  status: ParticipantStatus
  offset: number | null
  time: number | null
  duration: number | null
}

export interface ActiveTabView {
  tabId: number
  title: string
  favIconUrl?: string
  /** Participant already living in this tab. */
  participantId: string | null
  candidates: CandidateView[]
  /** Content scripts cannot run here (browser pages, web store, ...). */
  restricted: boolean
}

export interface ViewState {
  phase: Phase
  timeline: number
  /** Every video has played to its end. */
  finished: boolean
  participants: ParticipantView[]
  activeTab: ActiveTabView | null
}

export type UiMessage
  = | { type: 'subscribe', windowId: number }
    | { type: 'add', tabId: number, frameId: number, candidateId: string }
    | { type: 'remove', participantId: string }
    | { type: 'reset' }
    | { type: 'set-offset', participantId: string, offset: number }
    | { type: 'clear-offset', participantId: string }
    | { type: 'nudge', participantId: string, delta: number }
    | { type: 'capture-offset', participantId: string }
    | { type: 'highlight', tabId: number, frameId: number, candidateId: string | null }
    | { type: 'focus', participantId: string }
    | { type: 'reopen', participantId: string }
    | { type: 'play' }
    | { type: 'pause' }

export interface BackgroundUiMessage { type: 'state', state: ViewState }
