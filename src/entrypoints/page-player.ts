import css from '@/assets/main.css?inline'
import { pagePlayer, registerPagePlayer } from '@/page-player/api'
import { createPagePlayer } from '@/page-player/mount'

/**
 * The Unison Player in the page of a video (`src/page-player/api.ts`). Injected by the background into the video's
 * frame when needed, in the content scripts' world; injecting it again leaves the one already there.
 */
export default defineUnlistedScript(() => {
  if (!pagePlayer())
    registerPagePlayer(createPagePlayer(css))
})
