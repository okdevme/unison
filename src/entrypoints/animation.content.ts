import { installAnimationPump } from '@/content/page-world/animation'

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_end',
  world: 'MAIN',
  main: installAnimationPump,
})
