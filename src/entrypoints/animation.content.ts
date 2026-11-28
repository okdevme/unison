import { installAnimationPump } from '@/content/animation'

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_idle',
  world: 'MAIN',
  main: installAnimationPump,
})
