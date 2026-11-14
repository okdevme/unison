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
    /** Play or pause the video as if the user clicked it, so that the engine sees a user action. */
    | { type: 'toggle', participantId: string }
    /** Set the sound of the video; omitted fields are left as they are. */
    | { type: 'volume', participantId: string, volume?: number, muted?: boolean }
    | { type: 'poll', participantId: string }
    | { type: 'highlight', candidateId: string | null }
    | { type: 'rescan' }
    /**
     * Open the Unison Player in this frame's page, showing the bound video itself in its slot (see `PagePlayer`). The
     * page player script must have been injected into the frame first.
     */
    | { type: 'open-page-player', participantId: string }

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
  /** Identifies the same video across sessions. */
  urlKey: string
  favIconUrl?: string
  tabId: number | null
  frameId: number
  status: ParticipantStatus
  /** The video itself plays, whatever the timeline does (e.g. a video awaiting its offset). */
  playing: boolean
  offset: number | null
  time: number | null
  duration: number | null
  /** Volume of the video in its tab, 0..1; null when it is not connected. */
  volume: number | null
  muted: boolean
}

export type TabKind = 'candidate' | 'extension' | 'player'

export interface ActiveTabView {
  tabId: number
  title: string
  favIconUrl?: string
  /** Participant already living in this tab. */
  participantId: string | null
  candidates: CandidateView[]
  kind: TabKind
  /** Content scripts cannot run here (browser pages, web store, ...). */
  restricted: boolean
}

export interface ViewState {
  phase: Phase
  timeline: number
  /** Timeline playback rate. */
  rate: number
  /** Every video has played to its end. */
  finished: boolean
  participants: ParticipantView[]
  activeTab: ActiveTabView | null
  /** Participant whose card is hovered in any Unison UI. */
  highlighted: string | null
}

export type UiMessage
  /** A UI in a page (the page player) can't tell its window: the window of its tab is taken then. */
  = | { type: 'subscribe', windowId?: number }
    | { type: 'add', tabId: number, frameId: number, candidateId: string }
    | { type: 'remove', participantId: string }
    | { type: 'reset' }
    | { type: 'set-offset', participantId: string, offset: number }
    | { type: 'clear-offset', participantId: string }
    | { type: 'nudge', participantId: string, delta: number }
    | { type: 'capture-offset', participantId: string }
    | { type: 'highlight', tabId: number, frameId: number, candidateId: string | null }
    | { type: 'hover', participantId: string | null }
    | { type: 'focus', participantId: string }
    | { type: 'reopen', participantId: string }
    /**
     * Show the tab of a video for a moment, so that the browser decodes its picture again, then come back to the tab of
     * the UI.
     */
    | { type: 'wake', participantId: string }
    /** Watch in the page of a video whose picture can't be mirrored: the Unison Player opens there (page player). */
    | { type: 'open-page-player', participantId: string }
    | { type: 'toggle', participantId: string }
    /** Pause a synced video apart from the others, or resume it at the current timeline position. */
    | { type: 'set-paused', participantId: string, paused: boolean }
    /** Set the sound of the video in its tab; omitted fields are left as they are. */
    | { type: 'set-volume', participantId: string, volume?: number, muted?: boolean }
    | { type: 'play' }
    | { type: 'pause' }
    | { type: 'seek', time: number }
    | { type: 'set-rate', rate: number }

export interface BackgroundUiMessage { type: 'state', state: ViewState }

// --------------------------------------------------- player <-> content script

/** Port opened by the Unison Player to the frame of a bound video to receive its picture. */
export const MIRROR_PORT = 'unison-mirror'
/**
 * Content scripts can't connect to other tabs: the page player opens this port to the background instead, which
 * connects `MIRROR_PORT` to the frame named by the first message and relays everything both ways.
 */
export const MIRROR_RELAY_PORT = 'unison-mirror-relay'
export interface MirrorRelayTarget { tabId: number, frameId: number }

export type MirrorRequest
  = | { type: 'start', participantId: string }
    | { type: 'answer', sdp: string }
    | { type: 'ice', candidate: RTCIceCandidateInit }
    /** Device pixels the picture is shown at, 0 × 0 when it isn't. The tab sends no more than that. */
    | { type: 'view', width: number, height: number }

/** Why a video cannot be shown in the player. */
export type MirrorIssue = 'protected' | 'cross-origin' | 'unsupported'

export type MirrorEvent
  = | { type: 'offer', sdp: string }
    | { type: 'ice', candidate: RTCIceCandidateInit }
    | { type: 'size', width: number, height: number }
    | { type: 'subtitles', text: string | null }
    /** The browser stopped decoding the picture because the tab is in the background. */
    | { type: 'frozen', frozen: boolean }
    /** Sent first on every connection; null when the picture can be shown. */
    | { type: 'issue', issue: MirrorIssue | null }
