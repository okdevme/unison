/** Every text and number shown in the store images. Edit here, then run `pnpm promo:render`. */
import { ChromeWebStoreIcon, FirefoxBrowserIcon } from 'vue3-simple-icons'
import appleTv from './assets/services/apple-tv.png'
import disneyPlus from './assets/services/disney-plus.png'
import hboMax from './assets/services/hbo-max.png'
import netflix from './assets/services/netflix.png'
import paramountPlus from './assets/services/paramount-plus.png'
import primeVideo from './assets/services/prime-video.png'
import youtube from './assets/services/youtube.png'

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
  site: 'YouTube',
  host: 'youtube.com',
  url: 'youtube.com/watch?v=dQw4w9WgXcQ',
  title: 'First time watching INTERSTELLAR | Movie Reaction',
  favicon: youtube,
  accent: '#ff0033',
  duration: 2 * 3600 + 21 * 60 + 5,
  channel: 'The Media Knights',
  subscribers: '579K subscribers',
  views: '842K views · 3 days ago',
} satisfies SiteVideo & Record<string, unknown>

export const movie = {
  site: 'Netflix',
  host: 'netflix.com',
  url: 'netflix.com/watch/70305903',
  title: 'Interstellar',
  favicon: netflix,
  accent: '#e50914',
  duration: 3600 + 58 * 60 + 40,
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

/**
 * Supported streaming services, as listed in the banner. Icons are the sites' own favicons in
 * `promo/assets/services/` (as PNG, transparency kept), shown as they are.
 * `id` names the pill's file in `--pills` renders.
 */
export const services = [
  { id: 'youtube', name: 'YouTube', icon: youtube },
  { id: 'netflix', name: 'Netflix', icon: netflix },
  { id: 'prime-video', name: 'Prime Video', icon: primeVideo },
  { id: 'hbo-max', name: 'HBO Max', icon: hboMax },
  { id: 'disney-plus', name: 'Disney+', icon: disneyPlus },
  { id: 'paramount-plus', name: 'Paramount+', icon: paramountPlus },
  { id: 'apple-tv', name: 'Apple TV', icon: appleTv },
] as const

/** Stores with a badge. `id` names the badge's file in `--badges` renders. */
export const stores = [
  { id: 'chrome-web-store', name: 'Chrome Web Store', icon: ChromeWebStoreIcon },
  { id: 'firefox-add-ons', name: 'Firefox Add-ons', icon: FirefoxBrowserIcon },
] as const
