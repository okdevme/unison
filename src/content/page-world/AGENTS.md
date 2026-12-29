# In the pages' own world

## Site adapters
Content time, seeks, plays and pauses go through `Media` (`src/content/video/media.ts`): the element, or a page-world
adapter (`src/content/page-world/page-media.ts`, MAIN-world content script, synchronous DOM-event protocol in
`src/core/page/media-protocol.ts`). Adapters (`src/content/page-world/adapters/`): Netflix (setting `currentTime`
breaks it, M7375; its element plays a "playgraph" with played ads stitched in, `PlaygraphClock`; API
`netflix.appContext.state.playerApp.getAPI().videoPlayer`, times from timers that hidden tabs throttle), Disney+
(`disney-web-player` ancestor's `mediaPlayer` and `stateStore`; element timeline rebuilt per seek, `AnchoredClock`
anchors at store updates), Avia/Paramount+ (`video.player`: `contentTime`/`streamTime`/`isAd`, `PlaygraphClock`), Hulu
(`DashPlayer.getSitePlayer()`, `getContentPlayerRef()` is a div around the video; element time is the content's) and
`patched` (pages whose element has own `play`/`pause`/`currentTime`, Apple TV: called in the MAIN world, which the
isolated world bypasses). Adapters with `state: () => null` only route commands. Plays through adapters can't see
autoplay refusals: `checkBlocked` infers them. Endless durations (Hulu, Disney elements) fall back to the page's
timeline slider (`src/content/video/timeline.ts`); caption/slider searches enter shadow roots
(`src/content/page/shadow.ts`, `chrome.dom` for closed ones).

## Known limitations
- Players that stitch ads into the content's own stream (server-side ad insertion) need an adapter like Netflix's:
  without one, the ad is taken for an interruption, but the element's time includes the ads, so after one the video
  no longer lines up with its start time. Ads were seen live on Netflix and Paramount+ only; the other services rely
  on the generic detection.

## Other scripts here
- `animation.ts` runs the frame callbacks of hidden pages: `src/content/mirror/AGENTS.md`.
- `tap.ts` passes on what pages append to their videos (Firefox): `docs/agents/firefox-copies.md`.
