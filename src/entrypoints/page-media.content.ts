import { installPageMedia } from '@/content/page-media'

/** The pages' own players, for those whose video element can't be driven as is (`src/content/page-media.ts`). */
export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_idle',
  world: 'MAIN',
  main: installPageMedia,
})
