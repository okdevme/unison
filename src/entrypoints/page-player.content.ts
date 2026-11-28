import css from '@/assets/main.css?inline'
import { pagePlayer, registerPagePlayer } from '@/page-player/api'
import { createPagePlayer } from '@/page-player/mount'

/**
 * The Unison Player in the page of a video (`src/page-player/api.ts`). Injected by the background into the video's
 * frame when needed, in the content scripts' world; injecting it again leaves the one already there.
 *
 * A content script registered at runtime rather than an unlisted script, though nothing registers it: in dev mode, WXT
 * reloads the whole extension on changes to an unlisted script, which the player's code is part of, and that would end
 * the player tab's HMR. Changes to a runtime content script that isn't registered only rebuild it.
 */
export default defineContentScript({
  registration: 'runtime',
  // Never registered, but required; the frames it is injected into are within the host permissions anyway.
  matches: ['<all_urls>'],
  main() {
    if (!pagePlayer())
      registerPagePlayer(createPagePlayer(css))
  },
})
