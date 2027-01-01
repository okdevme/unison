import type { CopyClock } from './copy/protocol'
import type { Order } from './layout/slots'
import type { LayoutEntry } from './layout/types'
import type { RawFormat } from './pictures/encoding'
import type { ApplyCommand, Candidate, ParticipantStatus, Phase, PlaybackReport, Role, UserEvent } from './types'

// ------------------------------------------------------ content -> background

export type ContentMessage
  = | { type: 'report', participantId: string, report: PlaybackReport }
    | { type: 'event', participantId: string, event: UserEvent, report: PlaybackReport }
    /** The page's address changed (`navigated`), but it still shows the same video. */
    | { type: 'stayed', participantId: string }

/**
 * Port a frame holds to the background for as long as it has videos, telling them each time they change. The browser
 * closes it however the frame goes: one that crashes, hangs or is removed never gets to say goodbye itself.
 */
export const VIDEOS_PORT = 'unison-videos'
export interface FrameVideos {
  candidates: Candidate[]
  /** The participant one of them is bound to, if any. */
  bound: { participantId: string, candidateId: string } | null
}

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
    /** The page's address changed without loading the page anew: `away` from the video's, or back to it. */
    | { type: 'navigated', participantId: string, away: boolean }
    | { type: 'highlight', candidateId: string | null }
    | { type: 'rescan' }
    /** Load a video its page leaves for later (`Candidate.unloaded`): only then it is known which one it is. */
    | { type: 'load', candidateId: string }
    /**
     * Open the Unison Player in this frame's page, showing the bound video itself in its slot (see `PagePlayer`). The
     * page player script must have been injected into the frame first.
     */
    | { type: 'open-page-player', participantId: string }
    /** Close the page player of this frame, if open: another player takes over. */
    | { type: 'close-page-player' }
    /**
     * Sent to a tab's top frame while the Unison Player is open in a page of the tab: title the tab as the player's and
     * show `icon` (a `data:` URL) as its favicon (see `src/content/page/tab-look.ts`).
     */
    | { type: 'decorate-tab', icon: string }
    /** The player closed: the tab gets the page's own title and favicon back. */
    | { type: 'undecorate-tab' }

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
  /** The video is protected (DRM): it can't be mirrored, only watched in its page. */
  protected: boolean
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
  /** Playing, but the timeline stands still until a video is there to play it again (its tab reloads, say). */
  waiting: boolean
  /** Timeline playback rate. */
  rate: number
  /** Every video has played to its end. */
  finished: boolean
  participants: ParticipantView[]
  activeTab: ActiveTabView | null
  /** Participant whose card is hovered in any Unison UI. */
  highlighted: string | null
  /** The Unison Player, if open; there is one at a time. */
  player: PlayerView | null
}

export interface PlayerView {
  tabId: number
  /** Set when the player is open in the page of this video (embedded), null in a tab of its own. */
  participantId: string | null
}

/**
 * What a player hands over to the one taking its place (another page or a tab of its own): its unsaved layouts and
 * what it was showing, so that moving the player doesn't start it over.
 */
export interface PlayerHandoff {
  layouts: LayoutEntry[]
  selected: string
  previous: string | null
  mode: 'player' | 'edit'
  order: Order
  hidden: string[]
}

export type UiMessage
  /**
   * A UI in a page (the page player) can't tell its window: the window of its tab is taken then. A Unison Player tells
   * that it is one, and the video it is embedded with.
   */
  = | { type: 'subscribe', windowId?: number, player?: { embedded: string | null } }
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
    /**
     * Open the Unison Player, or bring it to the front: in the page of a video (embedded, for videos whose picture can't
     * be mirrored), or in a tab of its own without `participantId`. A player open elsewhere hands over and closes.
     */
    | { type: 'open-player', participantId?: string }
    /** A player's answer to `handoff`. */
    | { type: 'player-state', state: PlayerHandoff }
    | { type: 'toggle', participantId: string }
    /**
     * Play a video the browser didn't let play by itself, as the user clicked for it. Where a click outside of its page
     * doesn't count, its tab is shown.
     */
    | { type: 'unblock', participantId: string }
    /** Pause a synced video apart from the others, or resume it at the current timeline position. */
    | { type: 'set-paused', participantId: string, paused: boolean }
    /** Set the sound of the video in its tab; omitted fields are left as they are. */
    | { type: 'set-volume', participantId: string, volume?: number, muted?: boolean }
    | { type: 'play' }
    | { type: 'pause' }
    | { type: 'seek', time: number }
    | { type: 'set-rate', rate: number }

export type BackgroundUiMessage
  = | { type: 'state', state: ViewState }
    /** To a player about to be closed for another one: answer with `player-state`. */
    | { type: 'handoff' }
    /** To a player taking over: what the previous one handed over. Sent before the first state. */
    | { type: 'restore', state: PlayerHandoff }

// --------------------------------------------------- player <-> content script

/** Port opened by the Unison Player to the frame of a bound video to receive its picture. */
export const MIRROR_PORT = 'unison-mirror'
/**
 * Content scripts can't connect to other tabs: the page player opens this port to the background instead, which
 * connects `MIRROR_PORT` to the frame named by the first message and relays everything both ways.
 */
export const MIRROR_RELAY_PORT = 'unison-mirror-relay'

/** A content script's page can't keep time while hidden: the background sends a message every period (ms) it names. */
export const TICKS_PORT = 'unison-ticks'
export interface MirrorRelayTarget { tabId: number, frameId: number }

export type MirrorRequest
  /**
   * `frames`: a token the tab's frames can be relayed to the player under (`RawSender`, Firefox): only the two of them
   * know it. `formats`: the ones the player can show such frames in, the one preferred first (`i420` where missing).
   * `bitmaps`: it also shows frames that stay on the GPU (`BitmapFrame`), which are preferred to all of them.
   * `copy`: the token what the page appends to its video can be handed over under, for a copy of it (`CopyPicture`).
   */
  = | { type: 'start', participantId: string, frames?: string, formats?: RawFormat[], bitmaps?: boolean, copy?: string }
    | { type: 'answer', sdp: string }
    | { type: 'ice', candidate: RTCIceCandidateInit }
    /** The copy of the video can't be shown: the tab sends its pictures after all. */
    | { type: 'pictures' }
    /** Device pixels the picture is shown at, 0 × 0 when it isn't. The tab sends no more than that. */
    | { type: 'view', width: number, height: number }
    /**
     * The frames (`frame`) up to `timestamp` were taken in: the tab sends more, bitmaps `hold` ms after their timestamps.
     */
    | { type: 'ack', timestamp: number, hold?: number | null }

/** Why a video cannot be shown in the player. */
export type MirrorIssue = 'protected' | 'cross-origin' | 'unsupported'

/**
 * A tab sends its picture over WebRTC (`offer`) where the browser lets it feed frames to a track (Chrome), as frames
 * over the port (`frame`) elsewhere (Firefox).
 */
export type MirrorEvent
  = | { type: 'offer', sdp: string }
    /**
     * A frame as it is, `width` × `height` (even) in `format`, its planes one after the other (`rawLayout`; `data` may
     * go on after them). `timestamp`: when the tab showed it, µs of its own clock.
     */
    | { type: 'frame', timestamp: number, width: number, height: number, format: RawFormat, data: ArrayBuffer }
    /**
     * The frames come through a relay frame in the tab's page from now on (`FrameRelay`), to the port the player
     * offers to the hub (`public/frames-hub.js`) under the token it sent in `start`.
     */
    | { type: 'relay' }
    /**
     * The player can show a copy of the video: of the `file` it is, or what the page appends to it, through a port that
     * comes under the token `copy` of `start`. The video's `clock` comes over this one. No pictures are sent unless the
     * player asks for them (`pictures`).
     */
    | { type: 'copy', file?: { url: string, duration: number } }
    | { type: 'clock', clock: CopyClock }
    | { type: 'ice', candidate: RTCIceCandidateInit }
    | { type: 'size', width: number, height: number }
    | { type: 'subtitles', text: string | null }
    /** The browser stopped decoding the picture because the tab is in the background. */
    | { type: 'frozen', frozen: boolean }
    /** Sent first on every connection; null when the picture can be shown. */
    | { type: 'issue', issue: MirrorIssue | null }
