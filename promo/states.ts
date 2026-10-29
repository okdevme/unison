import type { SiteVideo } from './content'
import type { ActiveTabView, ParticipantView, ViewState } from '@/core/protocol'
import { movie, offset, reaction, syncedAt } from './content'

const REACTION_TAB = 1
const MOVIE_TAB = 2

function tab(video: SiteVideo, tabId: number, time: number, participantId: string | null = null): ActiveTabView {
  return {
    tabId,
    title: video.title,
    favIconUrl: video.favicon,
    participantId,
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
    favIconUrl: video.favicon,
    tabId,
    duration: video.duration,
    ...rest,
  }
}

const anchor = (time: number) => participant(reaction, REACTION_TAB, 'anchor', { status: 'synced', offset: 0, time })

/** Reaction tab is active, nothing in Unison yet. */
export const pickMain: ViewState = {
  phase: 'paused',
  timeline: 0,
  finished: false,
  participants: [],
  activeTab: tab(reaction, REACTION_TAB, offset),
}

/** Reaction is the main video, the movie tab is active. */
export const addMovie: ViewState = {
  phase: 'paused',
  timeline: offset,
  finished: false,
  participants: [
    anchor(offset),
  ],
  activeTab: tab(movie, MOVIE_TAB, 0),
}

/** Both play in sync. */
export const synced: ViewState = {
  phase: 'playing',
  timeline: syncedAt,
  finished: false,
  participants: [
    anchor(syncedAt),
    participant(movie, MOVIE_TAB, 'follower', { status: 'synced', offset, time: syncedAt - offset }),
  ],
  activeTab: {
    ...tab(movie, MOVIE_TAB, syncedAt - offset, 'follower'),
    candidates: [],
  },
}
