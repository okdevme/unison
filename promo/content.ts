/** Every text and number shown in the store images. Edit here, then run `pnpm promo:render`. */
import appleTv from './assets/services/apple-tv.svg'
import disneyPlus from './assets/services/disney-plus.png'
import hboMax from './assets/services/hbo-max.svg'
import netflix from './assets/services/netflix.svg'
import paramountPlus from './assets/services/paramount-plus.svg'
import primeVideo from './assets/services/prime-video.png'
import youtube from './assets/services/youtube.svg'

function favicon(background: string, glyph: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${background}"/>${glyph}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export const brand = {
  name: 'Unison',
  tagline: 'Watch videos in sync across tabs',
  description: 'Line up a reaction with the movie, a commentary with the match, or any videos on any website.',
}

export interface SiteVideo {
  site: string
  host: string
  url: string
  title: string
  favicon: string
  /** Progress bar color of the fake player. */
  accent: string
  duration: number
}

export const reaction = {
  site: 'ReactTube',
  host: 'reacttube.com',
  url: 'reacttube.com/watch?v=k7Qx2Lm9',
  title: 'First time watching INTERSTELLAR | Movie Reaction',
  favicon: favicon('#f43f5e', '<path d="M6 4.5v7l5.5-3.5z" fill="#fff"/>'),
  accent: '#f43f5e',
  duration: 2 * 3600 + 21 * 60 + 5,
  channel: 'The Media Knights',
  subscribers: '579K subscribers',
  views: '842K views · 3 days ago',
} satisfies SiteVideo & Record<string, unknown>

export const movie = {
  site: 'Streamly',
  host: 'streamly.tv',
  url: 'streamly.tv/watch/interstellar',
  title: 'Interstellar',
  favicon: favicon('#0d9488', '<path d="M5 10.5c1 1 4.5 1.3 5.5-.2 1-1.6-1.8-2.3-3-2.6S5 6.6 5.8 5.4c.9-1.4 3.6-1 4.7-.2" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round"/>'),
  accent: '#14b8a6',
  duration: 3600 + 58 * 60 + 40,
  meta: ['2024', '1h 58m', 'Sci-Fi', '4K'],
  synopsis: 'In a dystopian future where Earth has become near-uninhabitable, a team of astronauts embark on a mission to find a new home for humanity.',
} satisfies SiteVideo & Record<string, unknown>

/** Reaction position at which the movie starts. */
export const offset = 4 * 60 + 12.5
/** Reaction position in the last step, while both play. */
export const syncedAt = 3600 + 2 * 60 + 15

export const steps = [
  {
    title: 'Pick the main video',
    caption: 'Open the reaction video<br>and add it to Unison.',
  },
  {
    title: 'Add another video',
    caption: 'Open the movie or episode in another tab. Click Unison and add it to sync.',
  },
  {
    title: 'Press play to sync',
    caption: 'Keep the main video playing. Start others at the matching moment.<br>Unison remembers the timing automatically.',
    players: ['Reaction', 'Movie'],
  },
  {
    title: 'Watch in Unison Player',
    caption: 'All videos in one tab, in a layout of your own.<br>Play, pause or seek and they all follow.',
  },
] as const

/**
 * Size of the Unison Player page in the last step, CSS px, and the scale the scene shows it at: laid out larger than
 * shown, so that its control bar has room.
 */
export const playerStage = { w: 896, h: 504, scale: 0.74 }

/** Saved Unison Player layout of the last step: the reaction fills the player, the movie sits on its bottom edge. */
export const playerLayout = {
  id: 'promo-layout',
  name: 'My layout',
  aspect: { w: 16, h: 9 },
  slots: [
    {
      id: 'reaction',
      rect: { x: 0, y: 0, w: 1, h: 1 },
    },
    {
      id: 'movie',
      rect: { x: 0, y: 0.43, w: 1, h: 0.57 },
    },
  ],
}

/** Supported streaming services, as listed in the banner. Icons are files in `promo/assets/services/`, shown round. */
export const services = [
  { name: 'YouTube', icon: youtube },
  { name: 'Netflix', icon: netflix },
  { name: 'Prime Video', icon: primeVideo },
  { name: 'HBO Max', icon: hboMax },
  { name: 'Disney+', icon: disneyPlus },
  { name: 'Paramount+', icon: paramountPlus },
  { name: 'Apple TV', icon: appleTv },
] as const
