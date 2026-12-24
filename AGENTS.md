# AGENTS.md

WXT + Vue 3 + shadcn-vue (Tailwind v4) browser extension syncing `<video>` playback across tabs. `README.md` is
for end users (features, usage, store links); keep internals here. If an untracked `AGENTS.local.md` exists, read it
too: it holds notes for the local machine and user.

## Guidelines
- Sound stays in the tabs: the player shows pictures only, and cards set the volume of the tab's `<video>`
  (`src/ui/VolumeControl.vue`, `set-volume`). Keyboard shortcuts exist in the Unison Player only; keys pressed on a
  card's volume slider stop there.
- Prefer generic sync logic over per-site adapters. Supported targets: YouTube, Netflix, Prime Video, HBO Max,
  Disney+, Paramount+ and Apple TV (Hulu has an adapter but isn't advertised), plus any site with a plain `<video>`.
- `README.md` describes the product in UI terms only. Update it when user-visible behaviour changes.
- Every user-visible change gets a changeset (`.changeset/<name>.md`, `"unison": patch|minor`): one short sentence
  for users, no internals. When the change is limited to one part of the extension, write it as
  "{Part}: {change}" (e.g. "Player: Show cross-origin videos whose server allows CORS"); parts are Player, Popup,
  Side panel, Panel (both).
- Changesets describe the net user-visible change from `main`, not each step of branch development. Fixes for bugs
  introduced on the same branch belong to the original change's changeset, not a separate fix entry. Before adding
  or keeping a changeset, compare with `main` and remove entries already released there.
- Commits: Conventional Commits subject (`fix(player): ...`) without a body.

## Commands
- Verify: `pnpm lint` (`@antfu/eslint-config`, `pnpm lint:fix` to autofix), `pnpm typecheck` (vue-tsc, needs
  `.wxt/` from `pnpm wxt prepare`/postinstall), then `pnpm test`.
- Single unit test: `pnpm vitest run tests/unit/engine.test.ts -t "<name>"`.
- `pnpm test:e2e` builds Chrome first. Playwright runs against `.output/chrome-mv3`, so after code changes
  run `pnpm build:chrome` before `pnpm exec playwright test -g "<name>"`.
- TypeScript is pinned to 6.0.x: `typescript-eslint` needs `<6.1`, `@vitest/eslint-plugin` needs `>=6`.
- Pre-commit hook (simple-git-hooks + lint-staged) runs `eslint --fix` on staged files. After changing the hook
  config, run `pnpm simple-git-hooks`. `SKIP_SIMPLE_GIT_HOOKS=1` skips it.

## How it works

```
content script (every frame) ── runtime messages ──► background (SyncEngine) ◄── port ── popup / side panel / player
```

- **Content script** (`src/content`) finds `<video>` elements (open shadow roots and iframes included), reports them,
  and drives the bound one: reports playback state, applies commands, and tells user actions apart from its own.
  Seeks, plays and pauses made with the page's own controls are user actions like any other.
- **Background** (`src/background`, the hub) owns the session, persists it to `storage.local`, polls bound videos,
  and rebinds videos after reloads or navigation. A video is recognised as "the same" by its tab URL (`urlKey`:
  YouTube video id; elsewhere origin + path + identifying query params) plus its duration.
- **SyncEngine** (`src/core/engine.ts`) keeps a single timeline in main-video time; each synced video maps to it as
  `local = timeline − offset`.
  - User actions on any video move the timeline; everyone else is aligned to it.
  - The main video drives the timeline clock; the others are drift-corrected by nudging `playbackRate` (±5 %), or by
    seeking when off by more than 1 s (0.25 s for players that reset the rate).
    Tabs report their time through `PlaybackClock` (`src/core/playback-clock.ts`): Firefox moves `currentTime` on only
    every 40 ms, as much as the drift that starts a correction, so videos 33 ms apart were sped up and slowed down by up
    to 4 % now and then (heard, and pictures uneven for seconds). The furthest of the latest readings is within 3 ms.
  - A video waiting for data for more than 400 ms, or playing an ad, triggers a barrier: all pause at the same
    timeline position and resume together once every video is ready.
  - Videos outside their range (before their start, after their end) are held paused and start automatically. Once
    every video has finished, the timeline stops, and "Play all again" starts over from the earliest start.
  - Disconnected videos are retried until their tab is closed or they are removed; the others keep playing.
  - Start times are remembered per main video / synced video pair; clearing one forgets it.
- When restoring a streaming video with automatic preload, wait for the first frame before seeking
  (`loadingFirstFrame`, `loadeddata`). On Firefox, YouTube could keep fetching only its own resume position
  after an earlier seek and never load Unison's position. Manual adds and metadata-only preloads don't wait.
- **Persistence:** tab reloads and SPA navigation away and back rebind the video and align it. After a service worker
  restart, content scripts keep their binding and re-attach. After a browser restart, the session is restored paused
  and videos rebind when their pages are opened again. Closing the main video's tab (or removing it) ends the
  session; closing a whole window keeps the videos, in case the browser is shutting down.
- **Unison Player** (`src/player`, `player.html`) is another UI client of the hub; the page player
  (`src/page-player`) is the same app mounted in the page of a video that can't be mirrored. Details below.

## Architecture notes
- Entrypoints are in `src/entrypoints/`: background, content script (all frames), popup, sidepanel, player. Popup
  and side panel both mount `src/ui/App.vue`; the player tab mounts `src/player/PlayerApp.vue`.
- `src/core/engine.ts` (`SyncEngine`) is pure: time and side effects come only through its `io`
  (`now`/`apply`/`changed`). Unit tests drive it by mutating the module-level `now` in `tests/unit/engine.test.ts`.
  Engine changes need unit tests.
- Naming: in code the main video is `anchor` and synced videos are `follower`s. Follower time =
  `timeline − offset`, and `offset === null` means "awaiting offset". In the UI, always say "Main video" /
  "Synced videos", never use reaction/movie wording. "Offset" is internal only: never show it in the UI. Use
  "Starts at" (or variants such as "Starts 1s later", "Start time", "Awaiting start").
- New UI actions go through four places: the `UiMessage` union in `src/core/protocol.ts`, `Hub.onUiMessage` in
  `src/background/hub.ts`, `send(...)` in `App.vue`, and the component emits
  (`VideoList.vue` → `ParticipantCard.vue` → `OffsetControl.vue`). Card buttons live in `src/ui/actions/`; each
  place passes the ones it needs into the card's `#actions` slot.
- `src/content/controller.ts` tells user actions apart from its own commands. A user seek emits on `seeking`,
  not `seeked`: switching back caused seeks into unbuffered ranges to be reverted.
  Players with a play state of their own (Prime Video) pause the element during seeks and undo plays/pauses made
  while busy: after a seek or a command, the controller "settles" (`Settling`): it reports the intended state, swallows
  the player's own plays/pauses (toward the intended state; against it while seeking/loading, or right after a seek
  the player made itself), re-applies a command the player undid, and kicks seeks stuck while paused with a cut-short
  `play()`+`pause()`. Only presses (`pointerdown`/`keydown`/`touchstart` outside `<unison-player>`) mark user intent.
  Don't swallow plays/pauses on timing alone: tests and media keys pause programmatically right after commands. The
  one exception, `COMMAND_ECHO_MS` (an undo within 150 ms of a command), applies only once the player was seen acting
  on its own (`selfWilled`); e2e tests acting right after a command should wait a moment.
  Adapter players move the content before their element (Netflix pauses, then seeks): `pageSeeked` reports such
  jumps as user seeks (on events, reports and polls); while a seek of Unison's is pending it ignores jumps back to
  where the video was (Disney's clock lags). Commands pause before they seek (Hulu resumes seeks made while playing).
- Videos ending before the timeline does never reach their end (streaming players close or go on to the next episode
  then): the engine sends them `holdAt` (`SyncEngine.holdPoint`, `SYNC.holdMargin` before the end; null for the
  videos the timeline ends with) with commands, and again from `tick` when the timeline's end moves. The controller
  pauses itself there (timer, plus each `timeupdate`) as a command of its own. From the hold point on, the engine
  treats the video as past its range (status "Finished").
- Content time, seeks, plays and pauses go through `Media` (`src/content/media.ts`): the element, or a page-world
  adapter (`src/content/page-media.ts`, MAIN-world content script, synchronous DOM-event protocol in
  `src/core/page-media.ts`). Adapters: Netflix (setting `currentTime` breaks it, M7375; its element plays a
  "playgraph" with played ads stitched in, `PlaygraphClock`; API `netflix.appContext.state.playerApp.getAPI()
  .videoPlayer`, times from timers that hidden tabs throttle), Disney+ (`disney-web-player` ancestor's `mediaPlayer`
  and `stateStore`; element timeline rebuilt per seek, `AnchoredClock` anchors at store updates), Avia/Paramount+
  (`video.player`: `contentTime`/`streamTime`/`isAd`, `PlaygraphClock`), Hulu (`DashPlayer.getSitePlayer()`,
  `getContentPlayerRef()` is a div around the video; element time is the content's) and `patched` (pages whose
  element has own `play`/`pause`/`currentTime`, Apple TV: called in the MAIN world, which the isolated world bypasses).
  Adapters with `state: () => null` only route commands. Plays through adapters can't see autoplay refusals:
  `checkBlocked` infers them. Endless durations (Hulu, Disney elements) fall back to the page's timeline slider
  (`src/content/timeline.ts`); caption/slider searches enter shadow roots (`src/content/shadow.ts`, `chrome.dom` for
  closed ones).
- Ads: `src/content/interruptions.ts` (page adapters, YouTube's `ad-showing`, visible ad labels/countdowns from
  `src/core/ad-labels.ts`, shorter duration; not for adapters that tell the content). Labels count only if seen with
  ancestors' opacity (Paramount+ fades its badge's container and keeps it) and while some video in the player plays
  (pause ads); not at all for adapters that tell the content (`tellsContent`). Captions in the page
  (`src/content/subtitles.ts`) need a caption word of their own in a name (`src/core/caption-names.ts`; titles are
  named "subTitle"/"subtitle" too) and no episode label; their text leaves out transparent copies and style sheets
  (`visibleText`). Native cue rendering of a moved video is hidden in the page player (`NATIVE_CUES`); CDP doesn't
  report `::cue` matches, so it is checked by eye. Next episode: URL change (hub) or a reload of the element with another
  duration that isn't an ad (`ControllerHost.changed`, the agent rescans before `unbound` so the hub doesn't rebind
  the old candidate).
- e2e fixture modes for this: `?stubborn=1` (Prime-like player), `?echo=1` (undoes the first pause, pauses for
  seeks), `?ads=1` (`showAd(seconds)`, badge faded afterwards), `?episodes=1` (`nextEpisode()` via MSE with another
  duration), `?avia=1` (SSAI player with Avia's API: pre-roll, mid-roll at 60 s, seeks moving before the element),
  `?patched=1` (Apple-like own `play`/`pause`), `?endless=1` (MSE with an Infinity duration and a timeline slider),
  `?modal=1` (player in a modal dialog), `?hulu=1` (Hulu-like site player: element 5 s ahead, slow seeks through
  another position), `?subs=dom` (with title decoys named like subtitles, a transparent clone and a
  rendered style sheet in the box), `?controls=1` (the page's own buttons and keys, through `window.player`, whose
  `time()` is the content's), `?xorigin=1` (video from the other host, localhost ↔ 127.0.0.1, no CORS; `=cors` with
  CORS allowed), `?preload=none` (set once loaded); see `tests/e2e/players.spec.ts`. User control through a page's own player is a required
  feature: the "own controls" tests cover it for each player kind.
- The hub is exposed as `globalThis.unison` in the service worker, which is handy for driving state in tests.
- Unison Player (`src/player/`): `player.ts` is the store shared by player and edit mode (provided once, returned as
  `reactive`, so no `.value` through `usePlayer()`). Pictures: `src/player/mirror.ts` opens `MIRROR_PORT` straight to
  the bound frame, `src/content/mirror.ts` answers with size and subtitles (`src/content/subtitles.ts`) and the
  picture: as frames packed on the GPU (`RawSender`, Firefox and Chrome, see below) where it can, otherwise as a
  WebRTC offer, which the rest of this paragraph is about. Its track comes from `src/content/frames.ts`: it polls
  `new VideoFrame(video)` every 4 ms (`src/content/ticks.ts`: a blob worker's timer, as Chrome throttles a hidden
  silent page's own timers to one wake-up a second, which mirrored at 1 fps until the tab was heard; where the page's
  CSP blocks the worker, even for content scripts (YouTube), the page's timer plus ticks from the background over
  `TICKS_PORT`. Not from the player: drawing pictures delayed its timer by 16 ms or more several times a second, which
  skipped frames at 60 fps) and
  writes each frame once to a `MediaStreamTrackGenerator`, stamped by `FrameStamps` (`src/core/stamps.ts`) from
  its media time on the wall clock, and repeats it every 250 ms while paused, as copies drawn into a canvas (on some
  machines Chrome passes a frame of the same decoded picture to the sender only once: a paused picture lost while the
  connection came up, or its encoding was off, never came). Don't go back to `captureStream()` (now
  only the fallback: Firefox, failed reads): it samples the element on a timer of its own (30 fps, or the rate it saw
  at start), which repeated every 4th frame of a 24 fps film and repeated or skipped others near the film's rate. The
  background is not involved in mirroring. Videos loaded from another origin without CORS (Streamable's CDN, in the
  iframe Blind Wave embeds) can't be read (`SecurityError`, the `cross-origin` notice): `src/content/cors.ts` probes
  the server with a CORS `fetch` (`credentials: 'omit'`) and, if it allows it, loads the element again as
  `crossorigin="anonymous"` through `VideoController.reload`, which treats the reload as Unison's own (no user event,
  no next episode, commands meanwhile applied once loaded) and puts back time, play state, rate and `preload`; once
  per element and URL, back as it was if the load fails. Hidden tabs get no `requestAnimationFrame`, which froze page-drawn
  subtitles (YouTube when muted, Vidstack players): while a mirror is open, the MAIN-world content script
  `src/content/animation.ts` runs a hidden page's frame callbacks from a timer and on `timeupdate`. Each `VideoTile`
  reports its device-pixel size (`Mirror.show`), the sink sends the largest as a `view`, and the source sizes, prices
  and pauses its encoding with `encodingFor` (`src/core/encoding.ts`). Codecs are ranked hardware-first via
  `mediaCapabilities.encodingInfo({ type: 'webrtc' })`. The player draws pictures into canvases
  (`src/player/picture.ts`: `MediaStreamTrackProcessor` → `FrameSchedule` in `src/core/pacing.ts` → `drawImage` in the
  first `requestAnimationFrame` from when a frame is due), with `<video>` only as a fallback (Firefox's
  `mozCaptureStream`). The processor's frames and the canvas (`transferControlToOffscreen`) go to a worker of their
  own (`src/player/track-worker.ts`), whose animation frames come on time whatever the player's page does: painted by
  the page, 20 ms of other work every 100 ms put 31 % of the frames of a 24 fps film off its 6/7-refresh cadence, in
  the worker none, at the same CPU.
  `FrameSchedule` paces by the frames' RTP timestamps (`VideoFrame.metadata()`), not their arrivals, and holds them
  back by a lag covering the arrivals' spread (about 25 ms). Don't show pictures with `<video>` or a
  `MediaStreamTrackGenerator` in the player: with two or more WebRTC video sinks on screen, Chrome's viz
  `FrameRateDecider` halves the display rate (165 → 82.5 Hz), and a video shows frames unevenly as they arrive. Keep
  encoder reconfigurations rare (settled views, shrink only by half, even sizes): on Windows, odd H.264 sizes fall
  back to software, and recreating hardware encoders often can kill the page's own decoder (`PIPELINE_ERROR_DECODE`,
  keyed mutex).
- Firefox (no `MediaStreamTrackGenerator`/`MediaStreamTrackProcessor`) sends no WebRTC and runs no video encoder:
  `RawSender` (`src/content/raw.ts`) sends each frame once, at the size shown, in a `RawFormat` (`src/core/encoding.ts`,
  BT.709 limited, laid out by `rawLayout`) the player named in `start` (`rawFormats()` in `src/player/picture.ts`):
  `rgtc` (luma in BC4 blocks, chroma in BC5, 0.75 bytes a pixel) where the player's WebGL 2 has
  `EXT_texture_compression_rgtc`, else `i420` (1.5 bytes). Each tick it checks `totalVideoFrames` (a hidden tab's own
  timers are throttled: same `ticks()` as Chrome) and takes a frame when it moved. `FrameGrabber`
  (`src/content/grabber.ts`) uploads the video to WebGL 2 (a GPU copy, also of 4K frames), scales it with a box filter
  (each pixel the mean of the source pixels it covers, as libyuv scales for WebRTC; mipmaps were visibly softer),
  packs it into the format in a fragment shader (a pixel of a 1024-wide RGBA texture per 4 bytes of the frame; for
  `rgtc` each block takes its lowest and highest sample as its ends and each sample the nearest of the 8 levels) and
  reads it back through a PBO without waiting for the GPU. The player uploads the blocks as they are
  (`compressedTexSubImage2D`) and the GPU decodes them as it samples, so every cost that goes with the bytes (readback,
  copies through the parent process, upload) halves. Blocks measured 52 to 68 dB PSNR against I420 on real frames,
  worst on burnt-in text edges, indistinguishable at 4× zoom. Don't read the element's own frame (`copyTo`,
  `new VideoFrame(video)`) or `createImageBitmap(video)`: Firefox reads them back (bitmap: 14 ms for 1440p, 27 ms for
  4K, then 38/75 ms to upload, against 1 to 2 ms for `texImage2D(video)`). Reading the picture also keeps Firefox from
  suspending a hidden video's decoding.
  A video suspended before the player opened (hidden for 10 s) and then sought plays on with `videoWidth` 0 and
  `readyState` 4 until something draws it: `RawSender.wake` does, and a `resize` brings the size back within ms.
  A video that isn't sought while suspended keeps its size.
  Firefox's `VideoFrame(video).timestamp` is whole seconds, so frames are stamped from the count of pictures
  (`CountedStamps`, `totalVideoFrames`) on an even grid, and the player's `FrameSchedule` evens out how they arrive.
  A byte budget (`rawMaxPixels`, 200 MB/s per video, from `FrameRate` and the format) caps the size for very large or
  fast pictures; flow control: at most 100 ms' worth of frames unacknowledged (`IN_FLIGHT_MS`, 6 at 60 fps, never fewer
  than 3), 2 grabs. Acknowledgements take 12 to 22 ms, but now and then up to 73 ms for all tabs at once: with 3 frames
  at 60 fps, each tab skipped a picture then.
  Why not encode: release Firefox gives extensions no hardware encoder (WebCodecs encodes in the tab's process, where
  only software encoders are allowed; the GPU-process WMF encoder is Nightly only, `media.use-remote-encoder.video.
  platform`). VP8 ran at libvpx's slowest speed, one thread per encoder, 4 encoder threads per process
  (`MediaPEncoder`): striped encoding still took 55 % of a 12-thread CPU for two videos in full screen and shrank them.
  Windows' software H.264 holds 12 frames (500 ms) unless flushed per frame (Firefox sets no `MF_LOW_LATENCY`), and
  still took nearly as much. Measured Dec 2026 (GTX 980, YouTube 1440p and kino 4K at 24 fps, player full screen:
  2560 × 1440 plus 1494 × 784): playback alone 3 %, with the player `rgtc` 8.3 % (I420 13.3 %); latency from grab to
  arrival 19/12 ms (I420 32/17), shown 41 to 48 ms after the tab showed it, 6 and 7 refreshes a frame at 165 Hz.
  Where the CPU goes (profile, % of a core, `rgtc`): GPU process `CanvasRenderer` (all WebGL of tabs and player:
  readback, uploads) 19, parent `IPDL Background` (every `MessagePort` message goes through the parent, also between
  frames of one process) 12, the player's workers 17 (deserializing, uploading), our part of the tabs' main threads 3
  to 5. Hardware encoders: none in WebCodecs or WebRTC (`encodingInfo` `powerEfficient` false for all codecs).
  Considered and left: streaming the page's compressed media (`SourceBuffer.appendBuffer`) to a second decoder in the
  player would cost no copies at all, but needs the init segments and buffered media from before the session, per-site
  MSE quirks (YouTube's quality and codec switches, ads), decoding twice (software VP9/AV1 on older GPUs) and frame
  sync between two decoders.
- Frames don't go over the extension port: Firefox keeps every port message in a `StructuredCloneHolder` in the
  sending process until a garbage collection, which a quiet tab rarely has (the tab grew by 130 MB/s, up to 7 GB).
  The content script posts them (`window.postMessage`, freed once sent, 1 ms a frame instead of 10) to a hidden
  extension frame in the page (`FrameRelay`, `src/content/relay.ts`, in a closed shadow root; `relay.html`,
  web-accessible in Firefox), which passes them to the player through a `MessagePort`. Firefox runs that frame in the
  page's process, on its main thread, and posting a frame to another process copies it there (3 to 4 ms a 1440p I420
  frame): a worker of the relay (`src/entrypoints/relay/worker.ts`) owns the port, the frames are moved to it for
  nothing. The player (`relayPort` in
  `src/player/frames.ts`) offers that port to a shared worker (`public/frames-hub.js`, plain JS at a fixed URL) under
  a token it sends in `start`; the relay claims it with the token in its address. Extension frames in web pages get
  no `getBackgroundPage`/`getViews`, hence the hub. The tab announces the relay (`relay` event) with its first frame;
  frames go over the port until the relay loaded, and for good if 3 frames sent through it in 2 s got no
  acknowledgement (a page could keep it from loading; only acknowledgements of relayed frames count). Pages that
  aren't secure contexts use the port: their relay frame isn't one either, and Firefox refuses it the player's
  (secure) shared worker. A new relay removes relay elements an earlier content script left in the page (the
  extension was updated). Acknowledgements still come over the port.
- Chrome sends frames too (packed, or as bitmaps, see below) wherever the player shows `rgtc`, both pages are secure
  contexts and the relay reaches the player (`MirrorSource.sendsFrames`). Measured Dec 2026 (GTX 980, YouTube 1440p and
  kino 1080p, player full screen): frames 7.7 to 8.8 % of a 12-thread CPU all told, hardware H.265 9.2 to 12.2 %
  (WebRTC's loopback network alone 1.5 to 2 %), software VP9 34 to 41 % (each source tab 16 to 17 %), playback alone 3.4
  %. Frames also show at the tile's exact size (WebRTC sends quarter-octave steps the player scales again), skip
  WebRTC's 20 to 25 ms jitter buffer and create no hardware encoders, which have killed pages' decoders. Chrome's
  extension ports carry JSON only: frames wait for the relay, and if it doesn't get them through (taken out of the page,
  no acknowledgement) the tab offers WebRTC after all (everything above about encoders, `encodingFor` and the received
  track holds for that fallback); the player drops the frames' picture for the track then, and the WebRTC connection for
  frames the other way round. Chrome passes `window.postMessage` between processes through the browser's (2 % of the CPU
  for two pictures, plus a copy in the relay): there the content script sends the relay a port of its own once
  (`FrameRelay` `direct`), which the relay's worker hands on to the player's picture (`{ source }`, `RelayOutput`), and
  the frames go straight from the tab to the player's worker. Firefox's ports go through its parent process and copy in
  the sending thread, so it keeps the relay's worker posting. `relay.html` is web-accessible in Chrome with
  `use_dynamic_url` (an id per session, so that pages can't find the extension): `getURL` gives that URL, but the
  document has the extension's own origin, which `postMessage` must name.
- With a GPU, Chrome's frames aren't read back at all (`BitmapFrame`): `FrameGrabber.bitmap` scales the picture as above
  into its canvas and takes it with `transferToImageBitmap()`, and posting that bitmap to the player's worker passes only
  a handle of its texture between the processes. A `bitmaprenderer` canvas shows it (`BitmapScreen` in `raw-worker.ts`),
  with nothing drawn. No packing, readback, copies, uploads or byte budget. The player asks for bitmaps in `start`
  (`showsBitmaps`: Chrome, WebGL 2 without a major performance caveat; a software bitmap would be copied, 7 to 9 ms for
  1280 × 720 against 0.5 to 0.8). Firefox has no such transfer and keeps `rgtc`. Frames are packed before the relay is
  open, and again after 3 bitmaps in a row got no acknowledgement (`MAX_LOST_BITMAPS`).
  Never post a bitmap to a port that is still on its way to another process: Chrome's posting main thread (the site's)
  hung for good, or the bitmaps got lost. So a direct port says `hello` first, and is used once the player's worker
  answered (`FrameRelay.openChannel`). A receiver that goes away later is harmless.
  Measured Dec 2026 (RTX 3060, i5-12400F, two pictures of 1276 × 718, hidden sources, % of one core for all of Chrome,
  before → after): 1440p + 4K at 24 fps 53 → 34 to 37 (playback alone about 21), 1440p + 1080p at 60 fps 97 → 58 and from
  51 to 58 fps with skips to 60 without, both paused 15 → 4. GPU load and power stayed the same. YouTube 1440p + kino
  1080p, player full screen, % of 12 threads: 6.0 → 4.3, paused 1.8 → 0.8.
  Tried and left, as they gained nothing: an integer packing shader, acknowledging straight to the tab, a clock in the
  relay's worker for pages that block workers (1 point of a core), animation frames only when a picture is nearly due
  (1 point), resting between the frames of a playing video (skipped some). `createImageBitmap` with a resize and a 2D
  canvas took 2 to 3 times the GPU time of the WebGL filter.
- `RawSender`'s clock (`ticks`, at a `Pace`, `src/core/pace.ts`) looks for a new picture every 8 ms up to 30 fps and
  every 4 ms above. While the video is paused or its picture isn't shown it rests for 200 ms at a time, and events and
  views wake it: that is what paused videos save, also in Firefox (18 → 8 % of a core).
- Chrome's `RawSender` polls `VideoFrame(video).timestamp` during playback and uses `FrameStamps`. On a hidden
  muted video, polling only `totalVideoFrames` let the counter jump in bursts about 250 ms apart. Firefox keeps
  the counter path as reading `VideoFrame` copies the pixels there. Measured Dec 2026 on this machine with a
  hidden 3840 × 2160 60 fps H.264 testsrc2 clip and a full-screen 2560 × 1440 player: Chrome went from 6.1 to
  59.5 screen changes/s (8.1% CPU after), Firefox 54.3 to 59.0 across runs (13.2% CPU). Screen samples hashed
  a 24 px wide stripe across the moving line, CPU samples ran separately for 10 s. These measure 1440p output.
- Chrome uploads the very `VideoFrame` it stamped. Uploading the element afterwards sometimes picked up the next
  picture, repeating one and skipping another. `FrameStamps('raw')` lets an early picture keep its media time.
  A burst at the start leaves the stamps up to 150 ms ahead for good, which is fine, as only the usual lateness counts.
  Limited to 150 ms from the wall clock itself, though, they started over once the clocks had drifted apart enough (70 ms
  an hour): nine pictures with the same stamp, and 4 s of pictures up to 12 ms off, or a video a picture later for good.
  `FrameSchedule('raw')` targets 22 ms after the median arrival relative to the capture grid, correcting at most
  1 ms per picture. A single slow upload used to move subsequent draws onto other uploads for several seconds.
  Bitmaps are drawn 23.5 ms after they came up at best; the tab holds them back for most of it (see below).
  Keep WebRTC's separate timing. On Firefox, forcing GPU completion, flushing every upload or drawing immediately
  didn't reliably improve the screen cadence.
- **Scope: one monitor.** The player is built for and measured on the primary (or only) screen for now, at the common
  rates of 60, 75, 120, 144 and 165 Hz. What a slower second screen on Windows needs (a limit on how often the page
  changes, fades in steps, Firefox's "Smoother pictures" option) and what was found out about it is on the branch
  `feat/secondary-monitor`, in its last commit. Don't add such logic here.
  The jitter and losses of two 4K 60 fps videos given below were measured in full screen on a second screen of 75 Hz next
  to a primary one of 165 Hz, and not yet on a primary one: take them for comparisons between builds only.
- **All pictures of the player are drawn together.** Each change of the page has the browser put it together once more, on
  the thread of the GPU process that also handles video decoding and the tabs' WebGL. So:
  - `Beats` (`src/core/beat.ts`): all pictures of the player are drawn by one worker (`showInWorker`), those of the same
    rate, or a whole fraction of the fastest one's, in the same animation frame.
    Wrap-arounds are what loses pictures there: moved past the edge of the time they may be shown at, all pictures of a
    video slip by one, for good, and one gets lost. The beat of the leading video goes on by an estimated period, and
    wandered to that edge within a minute (11 slips in 15 minutes of Firefox, 1 in 27 of Chrome, in a plain page none).
    So it is taken back to where it was put (`HOME_RATE`), moves only for savings that add up (`WORTH`), and pictures may
    go 6 ms past the edge on either side before they turn (`TURN_AFTER`). When the leading video's beat moves, the others
    go along by as much (`travelled`) instead of to the closest of their own pictures. `beat.test.ts` plays five minutes
    to check it.
  - After a hold-up of the player's worker (10 to 30 ms, a few times an hour), `Painter` shows the picture before the
    latest one due, where the screen has refreshes to spare (`Beats.spare`), instead of leaving it out.
  - The stage (`showOnStage`, `src/player/stage.ts`, `src/player/stage-screen.ts`): with two or more
    pictures, one canvas under the tiles shows them all, drawn by the pictures' worker. In canvases of their own, two
    pictures drawn at once still reached the screen a refresh apart now and then (0 to 24 times in 40 s, 40 in 12,134
    pictures; none in 12,128 on the stage), as Chrome's compositor takes each canvas for a source of its own. Details
    below.
  - The canvases are drawn in a task right after the animation frame (`afterwards` in `raw-worker.ts`): Chrome's
    compositor waits for canvases drawn there, but not for those drawn in a worker's animation frame, which showed one
    of two pictures a frame of the compositor's later. All of them are drawn in the same task: with one each, the
    compositor's messages for the canvases came in between, one canvas had nothing new to answer with and missed its
    turn, and the page changed twice (3 % of the pictures).
  - Tried and left: canvases of the page's own, painted together from the worker's messages (one frame of the
    compositor's for both, but jitter 6.6 ms instead of 4.5 and 8 ms later).
  - Films (below 40 fps) keep their own moments.
  - Everything else that changes in the player counts as well: the playhead moves 4 times a second at most, not at all
    while the controls are hidden. Think of this before animating anything while videos play. An e2e test checks that the
    page of a player left alone doesn't change at all.
  - The page player shows each mirrored picture in a frame with a worker of its own, next to the page's video: those
    aren't drawn together.
- The stage: tiles describe their picture (`useStaged` in `VideoTile.vue`: id, opacity, corners), `useStage` in
  `LayoutCanvas.vue` adds their places (whole device pixels, `src/core/stage.ts`) and sends the arrangement to the
  worker, which answers with the pictures it shows (`staged`). Only then do their tiles turn transparent and their own
  canvases invisible. A picture that leaves the stage goes back to its canvas the same way, and the stage keeps showing
  it until the page switched. The own canvases stay for a single picture (handing a bitmap over costs no drawing),
  WebRTC and the page player.
  - `BitmapStage` draws bitmaps, `PackedStage` (`src/player/packed.ts`) packed frames (Firefox, Chrome without a GPU):
    these are uploaded to the stage's own WebGL context while it shows them. Contexts share no textures, so the latest
    frame's bytes are kept, to be uploaded again when its picture moves to the stage or back.
  - As the stage is below all tiles, slots are cut out (`cutOut`, a `clip-path`) where a picture on the stage covers
    them: the subtitles of a film would show over an inset otherwise.
  - `BitmapStage` draws front to back (`destination-over`) and cuts rounded corners out of each picture with a small
    mask before the next one goes under it. Don't clip there: one `clip()` for corners of 10 px took 8 % of the GPU
    instead of 5.6 (as much for the corners alone), and Chrome doesn't smooth clips in workers. A pattern as the fill of
    a rounded shape held on to 4 GB of the GPU's memory.
  - Send an arrangement only when it differs (`unchanging` in `stage.ts`): the hub's state comes 4 times a second and
    makes all tiles and slots anew. Sent each time, the stage was drawn between two pictures, 64 changes of the page a
    second instead of 60, which raised the jitter from 4.3 to 6.5 ms. Count `DXGISwapChainImageBacking::Present` in a
    trace of `gpu` when pictures come late although they are drawn evenly.
  - Moving the canvas in the page (the player and its editor each have a `LayoutCanvas`) and drawing it anew at the same
    time showed nothing for a frame: the arrangement is sent two animation frames later (`put`). To look for such
    flashes, record `Page.startScreencast` (every frame) over CDP and count the bright pixels of each.
- **When a tab reads a picture decides when the player's page gets to the screen.** Reading it frees its texture, and
  Chrome decodes the video's next one into that at once: 6 ms for a 4K picture, 12 of every 16.7 ms with two videos. All
  the GPU is asked to draw meanwhile waits for it. GPU fences showed it: a page took 8 to 12 ms from its animation frame
  if pictures were read just before, 3.5 to 4 ms if that was 13 ms ago: at 165 Hz, that decides between two refreshes.
  - So the player calls each tab for the next picture 1 ms after it drew one (`callNext` in `raw-worker.ts`, straight to
    the tab through the frames' port, `RawSender.next`): decoding gets the whole time until the next page. Pages done
    after more than 10 ms: 2 % instead of 17, after more than 6 ms: 30 % instead of 65. Called at once, reading got ahead
    of a quarter of the pages; 2 ms after the draw, 8 % were late.
  - The call names the picture drawn: the next one may be on its way already, and the one after it isn't meant.
  - Below 45 fps or so, the next picture hasn't come up by then. Such pictures, and any not called for, are held back for
    as long as the player asks in its acknowledgements (`FrameSchedule.hold`): read 6.5 ms before they are drawn, those of
    all tabs together. Read when they come up instead, two 4K videos had a jitter of 5.35 ms, a plain page has 4.64.
  - Tried and left: other times to hold pictures back (between 4 and 21.5 ms), freeing them later than they are read, and
    reading each a fixed time before the animation frame expected to show it. That one comes 12 or 18 ms after the one
    before (165 Hz), so in half of the cases it got in the way of the page before.
- After the computer was busy for a moment (all cores for 20 ms are enough), Chrome brings up the pictures of a hidden
  video 8 to 12 ms earlier or later than before, for good, although the video's clock and the stamps go on evenly.
  Following that, the player moved all pictures at once, and videos turned, losing a picture (3 times in 50 runs of 40 s;
  with such moments provoked every 2 s, 6 times in 2 runs, now 0 in 3). So times count from the stamps: tabs tell when
  they sent a picture (`BitmapFrame.age`) and when pictures typically come up (`late`, `FrameStamps.lateness`), and hold
  them back from the stamp on. The leading video stays on its beat as long as its pictures come in time
  (`EARLIEST_HELD`, `LATEST_HELD`), and goes back to the best moment by 0.02 ms a picture (`GLIDE`). It also glides away
  from where another video turns (`TURN_MARGIN`): one that started 1 ms from there stayed for 20 s, then turned after all
  (2 of 28 runs).
- Chrome moves a hidden video on when it is looked at (`new VideoFrame(video)`), and picks the picture for as long ahead
  as the last look was ago (`VideoFrameCompositor::UpdateCurrentFrameIfStale`): after a stall of the page by 12 to 20 ms,
  pictures were skipped for good. So `RawSender` looks at every tick, also while the player owes it acknowledgements,
  and holds the pictures back until there is room (`MAX_HELD`). It also asks for `requestVideoFrameCallback` twice a
  second (`keepMoving`, above 30 fps): the callback never comes in a hidden page, but Chrome moves the video on by the
  screen's refreshes for a second each time, off the page's main thread. Lost with two 4K 60 fps videos, 6 runs of 40 s
  each in turns: 1 of 28,788 pictures with it, 4 of 28,796 without, for 7 % of a core.
- Those stalls come from Chrome's priorities: it runs the process of a hidden tab at idle priority unless the tab is
  audible (louder than -72 dBFS; muted ones, `--mute-audio` and fake sound devices don't count). With the sound at 2 %,
  12 of 15 stalls fell into quiet passages of the videos, the other 3 were close to that level. Audible all the time (a
  40 Hz tone at -63 dBFS), 1 of 143,971 pictures was lost, otherwise 17 of 201,546: in the tab, which never saw them (in
  a plain page 56 of 52,790, all in one run). An open browser whose background tabs all wake up once a minute is enough
  to hold up a silent tab for 15 to 25 ms.
  Tried and removed on purpose, don't add it back: hidden tabs playing a tone of their own (20 Hz at -63 dBFS, far below
  what can be heard) while the player showed a video above 30 fps. Windows then ran their processes at normal priority (8
  instead of 4 in `Win32_Process.Priority`), and 1 of 100,780 pictures was lost, against 13 of 189,555 without. Too little
  to gain for a speaker icon on tabs that are silent. Nothing else an extension can do raises a tab's priority
  (`components/performance_manager/priority`): messages from extensions don't count.
- Tried and left: a `desynchronized` canvas (old pictures flickered up in between), and a worker per picture
  agreeing over a `BroadcastChannel` (their clocks differ by up to 0.1 ms: some were drawn apart each second).
- In Firefox, pages missed their turn on the screen for reasons of ours. What makes that happen less often:
  - `Beats.place`: the decoder handing a 4K picture over (`CopyDecodedVideo` in the GPU process, 2 ms before the tab
    notices it) keeps the GPU busy for 4 to 5 ms, and pages drawn meanwhile come late. Tabs tell when each picture came up
    (`RawFrame.up`), and the leading picture's beat moves to where pages come most evenly, for all videos together.
    `WAITS` is measured: the draw moved in steps through the whole period, 1170 stretches of a second, with
    `gfx.webrender.compositor` off. Jitter 4.3 ms with the animation frame 1.5 to 4.5 ms after the latest picture of
    either video, 4.9 ms with 6 to 7.5 and 5.5 ms with 7.5 to 9. Tables fitted to how long single pages took to the
    screen did no better than none (matching pages to pictures is too uncertain), so measure the jitter of whole
    stretches.
    The videos' pictures may come up at other moments after a while, as they are kept in step: savings are summed up,
    and the beat moves once they are worth it (`WORTH`), at once while the videos start.
    `performance.timeOrigin` of two processes was up to 1.3 ms apart, differently each time, so these times go by
    `WallClock` (`src/core/wall-clock.ts`), steady to 0.1 ms.
  - Packed frames are uploaded 4 ms after a draw (`uploadLater` in `raw-worker.ts`): as they came they held up draws,
    right after a draw they got to the GPU before it.
  - `SteadyFrames` (`src/player/steady-frames.ts`): a worker gets its animation frames through the parent's background
    thread, which passes the frames' messages too, so a fifth of them came 3 to 6 ms late. A timer runs those. Its ticks
    follow the times the browser tells: Firefox's clock slips by 2 ms every other second in one of five runs or so.
    Timers going on from the ticks they ran themselves stayed off the screen's ticks from then on, and the shortest time
    between two ticks taken as their length was wrong for up to the whole run after one told late (2.0 → 1.3 % on average
    without such runs). It also tells ticks in turns too early and too late at times (5.5 and 6.6 ms apart), so their
    length comes from two at a time: taken from single ones, all pictures were drawn off the ticks for a whole run (10 %
    lost). Chrome uses it as well, where it makes no difference.
  - `FramePacer` takes the frame rate anew after 12 frames in a row that look like a burst: a duration taken from a
    stuttering start (89 ms) stayed for good, and that picture never got onto the beat.
  The tabs' own copies and read-backs hardly matter: leaving them out, splitting them or moving them gained nothing. Nor
  did when frames are uploaded (2 to 8 ms after a draw, taking turns in one run: no trend).
  To look at it, record all threads of the GPU process with `Services.profiler` (chrome scope, e.g. over BiDi; the
  `MOZ_PROFILER_SHUTDOWN` file leaves that process out): `CompositeToTarget`, the Renderer's `Composite #2`,
  `CopyDecodedVideo`.
- To distinguish a skipped picture from a still scene, encode the frame number as black and white bars and read
  their centres from the screen. On the 165 Hz display with a hidden, muted 3840 × 2160 H.264 source at 60 fps
  and a 2560 × 1440 player, screen sampling missed 1 number in 18 s on Chrome and 3–19 in 20 s on Firefox.
  The worker can draw pictures that screen sampling misses. Check for an overlapping window even if the browser
  reports focus. With both real Firefox tabs hidden, moving areas of both pictures measured 24 changes/s.
- The player shows the frames with `RawPicture` (`src/player/picture.ts`) and its worker (`raw-worker.ts`),
  which gets the relay's port itself: each frame is uploaded to WebGL textures before it is due (one set of planes per
  frame waiting, so showing one is only a draw), converted on the GPU and paced by the shared `Painter`
  (`src/player/painter.ts`) in the worker's own animation frames. Nothing is read back. All pictures of a page share the
  worker (`showInWorker`).
- A hidden player (`document.hidden`) reports empty views (`useMirrors` in `src/player/mirror.ts`): tabs stop sending
  (Chrome: encoding) once the shrink delay passed, and start again at once when it shows.
- The player's playhead (`usePlayhead` in `src/player/player.ts`) moves in steps on a timer: by a device pixel of a
  timeline as wide as the window, or a second, and at most 4 times a second, and rests while the controls are hidden
  (see above; `aria-valuenow` rests with it). Moved in every animation frame, it repainted the whole player at the
  screen's rate (165 Hz), which cost Firefox about 2 % of a 12-thread CPU. Seek from `player.now()`, the exact position,
  not from the playhead.
- Tiles are placed on whole device pixels with even sides (`box` in `LayoutCanvas.vue` and `VideoTile.vue`), and the
  view a tile reports is that size: a picture sent at that size shows pixel for pixel. Placed between pixels or a
  pixel off, the browser scales it once more, which blurs it in wide bands.
- Page player (`src/page-player/`, entry `src/entrypoints/page-player.content.ts`): for videos whose picture can't be
  mirrored (DRM, other origins), "Watch in its tab" and the popup's default open (`open-player` with a `participantId`)
  make the hub inject the player bundle into the video's frame on demand; the agent then mounts `PlayerApp` there, in a
  closed shadow root of a top-layer `<unison-player>` popover, and the video's tile moves the page's own `<video>` into
  its slot with `moveBefore` (back before a placeholder comment on release or close). Keep it generic, no per-site code.
  The player learns of it through `useEmbed()` (`src/player/embed.ts`): content scripts have no `tabs`/`windows`, so
  mirror ports go through `MIRROR_RELAY_PORT` in the background, `subscribe` takes the sender tab's window and `wake` is
  a hub message. Inside the shadow root: hotkeys listen on the embed root (`HotkeysProvider` default `target`), portals
  go to `embed.portal` (`ConfigProvider` `teleportTo`), full screen is the embed root's, `shadowStyles` turns `:root`
  into `:host`, `rem` into `px` and `@property` into plain defaults, and `mount.ts` keeps focus in the player (pages
  refocus their own elements on play/pause) and mounts the host inside a page's open modal dialog (Apple TV: the rest
  of the page, top layer included, is inert). Playwright can't see into the closed root; drive it through the CDP
  accessibility snapshot.
- The page player's pictures: in Chrome and Firefox each mirrored picture sent as frames uses an extension iframe
  (`frames.html`, web-accessible; `FramesHost`
  in `src/player/frames-host.ts`), which runs `raw-worker.ts` on a canvas of its own and takes the frames from the hub
  under the picture's token itself: content scripts can't start the extension's workers (a worker URL resolves against
  the page) nor reach its shared worker. Don't hand the page player's canvas to such a frame's worker instead
  (`transferControlToOffscreen` and `postMessage`): Firefox drew it, but showed the new pictures only while the page
  around it repainted (2 to 3 s of controls fading, then a still). Tiles move pictures with `moveBefore` (`place` and
  `clear` in `frames-host.ts`), and a frame picture no tile shows waits in the player's root (`park`): a frame taken out
  of the page reloads, and its relay is gone then. A keyed handshake transfers a private port for worker messages.
  Replying directly to the page would reveal Chrome's stable extension id in the message origin.
- While a page player is subscribed, the hub decorates its tab through the top frame's agent (`decorate-tab`,
  `src/content/tab-look.ts`): title "Unison Player in {page title}", favicon composed as an SVG (`src/core/tab-icon.ts`)
  from Unison's icon and the page's favicon, fetched by the background into a `data:` URL. Undone on the player port's
  disconnect. The hub strips the prefix and keeps the old favicon of decorated tabs, so cards show the page's own.
- The page player's entry is a content script with `registration: 'runtime'` that nothing registers (the hub injects
  it with `executeScript`), not an unlisted script: WXT's dev mode reloads the whole extension on changes to unlisted
  scripts, which the player's code is part of, and that ended the player tab's HMR.
- One player at a time, enforced by the hub: players subscribe with `player: { embedded }`, `ViewState.player` names
  the open one. Switching asks the old player for its state (`handoff` → `player-state`), closes it (`tabs.remove` or
  `close-page-player`, no unload prompt since `handedOff`), and sends the state to the new one before its first
  `state` (`restore`, via `storage.session`). Protected videos: `PlaybackReport.protected` (`mediaKeys` or
  `encrypted`), kept as `ParticipantRecord.protected`. e2e: `?drm=1` sets Clear Key media keys on the fixture.
- Layout geometry, snapping and slot bookkeeping are pure in `src/core/layout.ts`; saved layouts, drafts and undo
  live in `src/player/library.ts`. Both are unit-tested. `order[i]` is the video of slot i (null = empty slot):
  edits of the shown layout remap it by slot id (`remapOrder`), switching layouts keeps the indexes. Auto slots
  have ids `auto:<participantId>`; changing Auto first clones it into a new unsaved layout.

## Known limitations
- One video per tab.
- Players that stitch ads into the content's own stream (server-side ad insertion) need an adapter like Netflix's:
  without one, the ad is taken for an interruption, but the element's time includes the ads, so after one the video
  no longer lines up with its start time. Ads were seen live on Netflix and Paramount+ only; the other services rely
  on the generic detection.
- A play or pause in a page with nothing pressed, right after a command of Unison's (within `COMMAND_ECHO_MS`), is
  taken for the player undoing the command once the player was seen acting on its own (Prime Video): such a media
  key press is then undone.
- A Netflix ad break reached while its tab was in the background was seen waiting until the tab was shown; the others
  wait with it (for 3 minutes at most).
- Volume sliders set the `<video>` element directly: players that keep their own volume (YouTube) show the old level
  in their own slider. Unmuting a video that started muted may pause it under the autoplay policy ("Needs a click").
- Firefox has no Chrome-style side panel (the sidebar is used). Its pictures go to the player uncompressed, about
  1.5 bytes per pixel shown per frame: larger or faster pictures than the byte budget allows (1440p at 24 fps fits,
  4K at 24 fps doesn't) are sent smaller. Without WebGL 2 it falls back to `mozCaptureStream`, which silences the
  element, so the content script plays the captured sound back in the tab.
- Cross-origin videos whose server allows CORS are loaded again when the player first shows them: a short buffering,
  which holds the others for a moment. Should the page load a video from a server without CORS into that element
  later, its first load fails and the element is loaded again as the page asked. Servers that need cookies for CORS
  aren't handled (the element stays cross-origin, "Watch in tab").
- The page player covers only the frame of its video (for a video inside an iframe it fills that iframe). Pages that
  replace their `<video>` element for ads aren't handled.
- Chrome stops decoding videos whose tab stayed in the background for a while before the player showed them. The
  player detects the still picture and offers "Show picture", which flashes the tab once.
- Pictures show slightly later than the tabs' sound: about 10 ms to encode, 17 to 30 ms in WebRTC's jitter buffer
  (`jitterBufferTarget = 0` is set; Chrome's `playoutDelayHint = 0` changed nothing) and 15–25 ms of pacing (up to
  50 ms), plus the screen's own delay. Without a hardware encoder, large pictures (4K full screen) can fall below the
  original frame rate, and cost far more: software VP9 for 2560 × 1440 plus 1616 × 848 at 24 fps took each source
  tab 16 to 17 % of a 12-thread CPU (35 to 42 % all told, against 8 to 10 % with hardware H.265). Firefox's frames in
  blocks (`rgtc`) cost 5 % on top of playback; Chrome sends bitmaps that stay on the GPU, or those blocks without one,
  and WebRTC only as the fallback.
- Over the WebRTC fallback, Chrome sends pictures in quarter-octave steps (`encodingFor`), so the player scales them
  once more (2560 × 1440 into a 2460 × 1384 tile). Sending the exact size would reconfigure the encoder at every
  settled resize, and new hardware encoders kill pages' decoders (three player reloads in a minute left kino's video
  with `PIPELINE_ERROR_DECODE: Failed to acquire key mutex`).

## UI
- `src/components/ui/` contains generated shadcn-vue components. If the `shadcn-vue` CLI fails (e.g. behind
  an HTTPS proxy), fetch `https://shadcn-vue.com/r/styles/new-york-v4/<name>.json` manually and fix `cn` imports to
  `@/lib/utils`.
- Tooltips use `src/ui/Tip.vue` (`<Tip text="...">` around one element; `TooltipProvider` is in `App.vue`). Don't use native
  `title` attributes. Wrap disabled buttons in a `<span>`, otherwise the tooltip never fires.
- Never put a `DropdownMenuTrigger` inside a `Tip` or `HoverCardTrigger`: the menu injects their popper and opens
  off-screen. Put the `Tip`/hover card around a `<span>` holding the whole `DropdownMenu`.
- Player shortcuts are declared with TanStack `defineAppHotkeys` in `src/player/hotkeys.ts`; show them with
  `useShortcut()` (`<Tip :shortcut>`, `DropdownMenuShortcut`). Reka menus handle keys on `window`, after the
  document listeners, so player shortcuts pause while a menu is open (`useMenuOpen`); dialogs get an exclusive
  `HotkeysProvider` scope in `PlayerRoot.vue`.
- The player is always dark (`<html class="dark">` in `src/entrypoints/player/index.html`).

## Testing quirks
- e2e (`tests/e2e/sync.spec.ts`, `tests/e2e/player.spec.ts`, `tests/e2e/players.spec.ts`, shared fixtures in
  `tests/e2e/helpers.ts`) launches a persistent Chromium context with the unpacked extension (`channel: 'chromium'`).
  A `Driver` talks to the background through the UI port from the popup page.
- Fixture server `tests/e2e/server.mjs` runs on :4517 with range support. `?slow=1` throttles the stream and
  delays seeks by 2.5 s. `?name=x` sets the page title to `Fixture x`. `?subs=track` adds a showing WebVTT track,
  `?subs=dom` subtitles drawn in animation frames next to a disabled `<track id="player-subtitles-0">`. Chrome
  fills `activeCues` of a paused video only once its time changes.
- Playwright's Chromium (WSL, no GPU) has WebGL 2 with RGTC (no hardware encoder): its tabs send frames like any
  Chrome's, and WebRTC only where a test takes the relay away (`frames the page keeps from the player go over WebRTC
  instead`) or removes it in the page player (`embed.spec.ts`). Whether they come as bitmaps depends on the machine
  (`failIfMajorPerformanceCaveat` in `showsBitmaps`): `BITMAPS=1` or `BITMAPS=0 pnpm exec playwright test` forces one or
  the other for all tests, `takeBitmaps` for one player. Run both after changes to how pictures are shown.
- Playwright pages are all visible (its focus emulation keeps every attached page visible), so the background-tab
  picture freeze ("Show picture") is not covered. To measure mirroring with a really hidden source tab, launch
  Chromium yourself with `--remote-debugging-port` under `xvfb-run` and drive it over raw CDP, which doesn't change
  visibility (create source targets in the foreground once, then open another: media of tabs never shown doesn't
  load; reach `unison` through the service worker target whose manifest name is Unison). Outbound `getStats()` in
  the source frame shows codec, size, fps, QP and `qualityLimitationReason`. Chromium without a GPU has no hardware
  encoders, so real encoder behaviour needs a desktop Chrome.
- Player pictures are `<canvas>` elements with a `framesShown` count and the received frame's `frameWidth` and
  `frameHeight` (`PictureCanvas`): workers paint them, so their own `width` isn't the place to look.
- `tests/fixtures/clock.webm` (120 s, shows its own timestamp) is regenerated by
  `node scripts/make-fixture-video.mjs`. It needs only Playwright's Chromium (WebCodecs VP9 plus an inline WebM
  muxer, no ffmpeg).
- To check the UI visually, write a throwaway Playwright spec that opens
  `chrome-extension://<id>/sidepanel.html` and screenshots it. Delete the spec afterwards.
- Automated tests run on local fixtures only. Real sites, browser-restart restore and the "window closed during
  shutdown" path are verified by hand.

## Debugging
- The hub is `globalThis.unison` in the service worker console. Build a session there: candidate ids are in
  `unison.frames` (tab → frame → candidates), then `await unison.add(tabId, frameId, candidateId)`; the first one
  added is the main video.
- Reloading the extension leaves the session paused: once `unison.engine.isConnected(id)` holds for every
  participant, resume with `unison.engine.play(); unison.updateTimer()`.
- Streaming tabs: read their state from the service worker with `chrome.scripting.executeScript({ world: 'MAIN' })`.
  This is also the way to get source-side truth without disturbing a hidden tab (no CDP focus emulation), e.g.
  `getVideoPlaybackQuality()` or polling `new VideoFrame(video).timestamp`. Netflix's tab title tells the episode.
  Reloaded tabs land on detail pages (Hulu: the series page, whose preview video is a candidate too) or need a click
  to play.
- DevTools focus emulation (Playwright, chrome-devtools-mcp) keeps every tab `visible` and disturbs a source tab's
  timing once it is inspected: measure mirroring from the player.
- Inbound WebRTC stats: wrap `RTCPeerConnection` in an init script of the player page to collect its connections,
  then `getStats()` on them. A negotiated H.265 means hardware encoding (Chrome has no software H.265 WebRTC
  encoder); `mediaCapabilities` `powerEfficient` is unreliable for this.
- Frame pacing: in the player page, watch `framesShown` of each canvas from a `requestAnimationFrame` loop and count
  refreshes between changes (a 24 fps video at 165 Hz should show 6s and 7s, rAF should tick every 6.06 ms). Timings
  of the received frames: `getStats()` inbound `jitterBufferDelay`, `totalDecodeTime`; `VideoFrame.metadata()` has
  only `rtpTimestamp`. It is the sender's capture time on the wall clock (90 kHz): even within 1 to 2 ms where
  arrivals spread over 30 ms, unchanged by seeks and playback rates, and running on through pauses (a paused hidden
  video keeps sending frames). To tune `FrameSchedule`, log `[performance.now(), rtpTimestamp]` per frame in
  `picture.ts` and replay it in a unit test (`tests/fixtures/arrivals-capture.json` is such a recording).
- Hidden source tabs make frames current unevenly (picked up 28 to 60 ms apart for a 24 fps film), and playback
  starts with a burst: `FramePacer` must cope with both (see `tests/fixtures/arrivals-30fps.json`). With stamped
  frames the RTP timestamps are exact (41.7 ms apart). Page timers of hidden tabs (setInterval, setTimeout,
  `scheduler.postTask`, `AbortSignal.timeout`) fire once a second unless the tab is audible; focus emulation hides
  that, so measure it under xvfb (see Testing quirks). Frames are picked up on the source page's main thread, so any
  long task there skips frames in the mirror (a `longtask` `PerformanceObserver` in the MAIN world shows them; a
  DevTools trace of the tab names the script). Ours count too: the caption search (`findCaptions`, every 2 s while a
  player shows none, as on YouTube with captions off) once took 60 ms in Chrome and 120 to 220 ms in Edge, from
  `chrome.dom.openOrClosedShadowRoot` (2 to 5 µs a call, more when it throws) asked again for each element on each
  level: `Shadows` asks each element once per search.
- Firefox pacing: the player's canvases are placeholders of worker canvases, and `framesShown` reaches the page a
  message later (a page main thread busy with frames delays it further), so measure in `raw-worker.ts` (temporarily
  log `performance.now()` and the due time per picture shown, fetched with a message). Sender stats: temporarily set
  `globalThis.__raw = this` in `RawSender` and read
  it with `browser.tabs.executeScript` from an extension page (it runs in the content scripts' scope, so wrap code in a
  function: a second `const` of the same name fails), which leaves a hidden tab hidden. A 24 fps film at 165 Hz should
  show 6 and 7 refreshes per frame, as in Chrome. Firefox's `performance.now()` has 1 ms steps in content scripts and
  extension pages. Latency across processes: stamp frames with `performance.timeOrigin + performance.now()` (one clock
  for all processes, within a millisecond).
- What Firefox shows on screen: its capture tools (`tabs.captureTab`, DevTools screenshots) miss worker-drawn canvases
  in web pages (black even where a picture shows), so check the real screen (see `AGENTS.local.md` for the Windows
  scripts): two grabs a second apart differ where a picture plays, and hashing rapid grabs of a small area counts the
  pictures shown per second.
- Firefox CPU by thread: the Firefox profiler with the `cpu` feature and all threads (`threads: ['*']`) saves a raw
  Gecko profile (JSON) whose samples carry `threadCPUDelta` (ns); summing them per thread, and per nearest label frame
  (`WebGLParent::RecvGetBufferSubData`, `PMessagePort::Msg_PostMessages`, JS functions), shows where mirroring costs.
  Process names there tell the extension process (`WebExtensions`) from the tabs'. A screenshot of the player shows its
  worker canvases only through `browser.tabs.captureTab` (DevTools screenshots come out black).
- Encoder rate control budgets frames from `maxBitrate`: with too little headroom, hardware encoders follow each cut
  with about a second of starved frames (QP up to 40, near-zero bitrate). Outbound `qpSum`/`bytesSent` sampled every
  200 ms shows it.
- Not reachable through DevTools: `chrome://` pages (`chrome://gpu`) and content scripts' isolated world, so outbound
  encoder stats need logging from `src/content/mirror.ts`.

## Store images
Chrome Web Store promo tiles (440×280, 1400×560) and screenshots (1280×800) are Vue scenes in `promo/` that render
the real UI (`src/ui/UnisonPanel.vue`) with mock state. The README shows copies of them from `docs/images/`: copy
them again after re-rendering.

```sh
pnpm promo                        # live preview of all scenes at http://localhost:4518
pnpm promo:render                 # promo/out/dark/*.png
pnpm promo:render --theme light   # promo/out/light/*.png; pass scene ids to render only those
```

- Texts, titles, times, offsets and the player's saved layout: `promo/content.ts`. UI states per step and the
  player's storage: `promo/states.ts`.
- The player scene shows the real `PlayerApp` in an iframe (`promo/player.html`). `promo/vite.config.ts` swaps
  `wxt/browser`, `src/player/mirror.ts` and `src/player/picture.ts` for `promo/mocks/` (fixed state, in-memory
  storage, stills as pictures): keep the mocks in step with those modules' exports. The page is laid out at
  `playerStage` (`promo/content.ts`, 16:9) and scaled down, and `promo/player.ts` hides the control bar's video menu,
  too wide for it. The page sets `data-ready` once its pictures show; the renderer waits for it. Code shown in the
  promo can't rely on WXT's auto-imports.
- Scene list and sizes: `promo/scenes.ts`. `promo/scenes/Banner.vue` adapts to any size with container queries.
- Video stills come from `promo/assets/reaction.jpg` and `promo/assets/movie.jpg`. Replace them to change every scene.
- `ElementHighlight` tracks a real control, keeping its outline and optional cursor attached as the UI changes.
- Popup scenes anchor enlarged `ExtensionPanel` components below the browser toolbar. The sync guide shows starting
  the movie while the main video plays, with `SyncLink` connecting the timestamp and play button. Adjust layouts in
  each scene's styles.
