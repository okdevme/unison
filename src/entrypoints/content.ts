import { Agent } from '@/content/agent'

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_idle',
  main(ctx) {
    new Agent(ctx).start()
  },
})
