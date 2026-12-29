import { installTap } from '@/content/page-world/tap'

/** Before the page's scripts: the player copies videos from the first piece their pages append on (Firefox). */
export default defineContentScript({
  include: ['firefox'],
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_start',
  world: 'MAIN',
  main: installTap,
})
