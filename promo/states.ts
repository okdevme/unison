import type { SiteVideo } from './content'
import type { ActiveTabView, ParticipantView, ViewState } from '@/core/protocol'
import { movie, offset, playerLayout, reaction, syncedAt } from './content'

const REACTION_TAB = 1
const MOVIE_TAB = 2
const PLAYER_TAB = 3

function tab(video: SiteVideo, tabId: number, time: number, participantId: string | null = null): ActiveTabView {
  return {
    tabId,
    title: video.title,
    favIconUrl: video.favicon,
    participantId,
    kind: 'candidate',
    restricted: false,
    candidates: [
      {
        tabId,
        frameId: 0,
        candidateId: 'v1',
        id: 'v1',
        width: 1920,
        height: 1080,
        visible: true,
        duration: video.duration,
        currentTime: time,
        paused: true,
        readyState: 4,
      },
    ],
  }
}

function participant(
  video: SiteVideo,
  tabId: number,
  role: 'anchor' | 'follower',
  rest: Pick<ParticipantView, 'status' | 'offset' | 'time'>,
): ParticipantView {
  return {
    id: role,
    role,
    title: video.title,
    url: `https://${video.url}`,
    urlKey: `https://${video.url}`,
    favIconUrl: video.favicon,
    tabId,
    frameId: 0,
    playing: false,
    duration: video.duration,
    volume: 1,
    muted: false,
    protected: false,
    ...rest,
  }
}

const anchor = (time: number) => participant(reaction, REACTION_TAB, 'anchor', { status: 'synced', offset: 0, time })

/** Reaction tab is active, nothing in Unison yet. */
export const pickMain: ViewState = {
  phase: 'paused',
  timeline: 0,
  rate: 1,
  waiting: false,
  finished: false,
  participants: [],
  activeTab: tab(reaction, REACTION_TAB, offset),
  highlighted: null,
  player: null,
}

/** Reaction is the main video, the movie tab is active. */
export const addMovie: ViewState = {
  phase: 'paused',
  timeline: offset,
  rate: 1,
  waiting: false,
  finished: false,
  participants: [
    anchor(offset),
  ],
  activeTab: tab(movie, MOVIE_TAB, 0),
  highlighted: null,
  player: null,
}

/** Both play in sync. */
export const synced: ViewState = {
  phase: 'playing',
  timeline: syncedAt,
  rate: 1,
  waiting: false,
  finished: false,
  participants: [
    {
      ...anchor(syncedAt),
      playing: true,
    },
    {
      ...participant(movie, MOVIE_TAB, 'follower', { status: 'synced', offset, time: syncedAt - offset }),
      playing: true,
    },
  ],
  activeTab: {
    ...tab(movie, MOVIE_TAB, syncedAt - offset, 'follower'),
    candidates: [],
  },
  highlighted: null,
  player: null,
}

/** Both play in sync in the Unison Player, open in a tab of its own. */
export const inPlayer: ViewState = {
  ...synced,
  activeTab: {
    tabId: PLAYER_TAB,
    title: 'Unison Player',
    participantId: null,
    kind: 'player',
    restricted: false,
    candidates: [],
  },
  player: { tabId: PLAYER_TAB, participantId: null },
}

const urlKey = (video: SiteVideo) => `https://${video.url}`

/** Storage of the Unison Player: the saved layout, picked for the reaction, with the videos in their slots. */
export const playerStorage = {
  'unison:layouts': [playerLayout],
  'unison:player': {
    layout: playerLayout.id,
    subtitles: true,
    mains: {
      [urlKey(reaction)]: {
        layout: playerLayout.id,
        order: [
          urlKey(reaction),
          urlKey(movie),
        ],
        hidden: [],
        savedAt: 0,
      },
    },
  },
}
