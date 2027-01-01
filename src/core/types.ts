export type Role = 'anchor' | 'follower'

export type Phase = 'paused' | 'playing' | 'buffering'

/** Status shown to the user, derived from participant state. */
export type ParticipantStatus
  = | 'disconnected'
    | 'awaiting-offset'
    | 'interrupted'
    | 'blocked'
    | 'buffering'
    | 'out-of-range'
    | 'finished'
    /** A synced video paused by the user apart from the others. */
    | 'paused'
    | 'synced'

/** A video element found by a content script. */
export interface Candidate {
  /** Unique within its frame for the lifetime of the content script. */
  id: string
  width: number
  height: number
  visible: boolean
  duration: number
  currentTime: number
  paused: boolean
  readyState: number
  /** A streaming player is still loading its initial position. */
  loadingFirstFrame?: boolean
  /** Where it is loaded from; unknown for streams (Media Source). */
  source?: string
  /** An ad played over the page's actual video. */
  ad?: boolean
  /** Its page leaves loading it for later, but it could be loaded (`isUnloaded`). */
  unloaded?: boolean
}

/** What a video looked like among the others of its page, to tell it from others as long as it. */
export interface VideoPlace {
  /** Its position among the videos of its frame. */
  index: number
  width: number
  height: number
  source?: string
}

/** Periodic playback snapshot sent by a bound content script. */
export interface PlaybackReport {
  /** Wall clock (Date.now()) when the snapshot was taken. */
  at: number
  time: number
  paused: boolean
  rate: number
  readyState: number
  seeking: boolean
  /** The element is waiting for data while it should be playing. */
  waiting: boolean
  duration: number
  /** Non-content playback detected (e.g. an ad). */
  interrupted: boolean
  /** While interrupted: the content is meant to play once that is over, nobody paused it. */
  resumes?: boolean
  /** The player put the video elsewhere on its own as it started up (`StartUp`), and Unison hasn't put it right yet. */
  strayed?: boolean
  /** Last play() attempt was rejected by the autoplay policy. */
  blocked: boolean
  ended: boolean
  /** The site resets playbackRate, so drift can only be corrected by seeking. */
  rateLocked: boolean
  /** 0..1, independent of `muted`. */
  volume: number
  muted: boolean
  /** The video is protected (DRM, encrypted media): its picture can't be read, only shown by its page. */
  protected: boolean
}

export type UserEventKind = 'play' | 'started' | 'pause' | 'seek' | 'rate'

/** A playback change initiated by the user (or the site), not by Unison. */
export interface UserEvent {
  kind: UserEventKind
  at: number
  time: number
  rate: number
  /** The page's or the browser's own doing, as the tab is hidden or was just shown (`src/content/video/hidden-tab.ts`). */
  byTab?: boolean
  /** Before Unison told the video where to be, in a page nobody touched: its player may just start up (`StartUp`). */
  early?: boolean
}

/** Instruction for a content script to bring its video to a state. */
export interface ApplyCommand {
  /** Local media time at `at`. When playing, the content script extrapolates. */
  time?: number
  at: number
  paused?: boolean
  rate?: number
  /** Timeline rate without drift correction. */
  baseRate?: number
  /** Minimal difference that justifies a seek, seconds. */
  seekThreshold?: number
  /** With `rate`: how long that rate holds before the content script goes back to `baseRate`, ms. */
  rateFor?: number
  /**
   * Local media time at which the content script pauses the video on its own, so that it never reaches its end
   * (players close or go on to the next episode then). Null clears it, undefined keeps the last one.
   */
  holdAt?: number | null
}

/** Persisted part of a participant. */
export interface ParticipantRecord {
  id: string
  role: Role
  /** Tab the participant lives in, null when unknown (e.g. after a browser restart). */
  tabId: number | null
  frameId: number
  candidateId: string | null
  urlKey: string
  /** What the page's address became while the video stayed (`refinesUrl`): the same video is found there too. */
  aliasKey?: string
  url: string
  title: string
  favIconUrl?: string
  /** Content duration captured when added, used to recognise the same video. */
  duration: number
  place?: VideoPlace
  /** followerTime = timeline - offset. Null while awaiting setup. Anchor is always 0. */
  offset: number | null
  /** A follower paused apart from the timeline: it keeps its offset, but is not synced until resumed. */
  paused?: boolean
  /** The video was seen protected (DRM): remembered while it is disconnected. */
  protected?: boolean
  /** Its sound, given back once it is connected again: pages may start over with their own. */
  sound?: { volume: number, muted: boolean }
}

export interface Clock {
  /** Timeline position (anchor time domain) at `wall`. */
  time: number
  wall: number
  rate: number
}

export interface SessionRecord {
  participants: ParticipantRecord[]
  phase: Phase
  clock: Clock
}
