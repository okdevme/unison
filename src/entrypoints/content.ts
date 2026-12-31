import { Agent } from '@/content/agent'

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  // Firefox takes `document_idle` for everything having loaded, which some pages take 20 s for. The others of this frame
  // (`page-media`, `animation`) go along with it.
  runAt: 'document_end',
  main(ctx) {
    const start = () => new Agent(ctx).start()
    // A page loaded ahead of its visit isn't the tab's yet, and its frames get other ids once it is.
    if ((document as Document & { prerendering?: boolean }).prerendering)
      ctx.addEventListener(document, 'prerenderingchange' as keyof DocumentEventMap, start, { once: true })
    else start()
  },
})
