# AGENTS.md

WXT + Vue 3 + shadcn-vue (Tailwind v4) browser extension syncing `<video>` playback across tabs. `README.md` is
for end users (features, usage, store links); keep internals here. If an untracked `AGENTS.local.md` exists, read it
too: it holds notes for the local machine and user.

## Guidelines
- Sound stays in the tabs: the player shows pictures only, and cards set the volume of the tab's `<video>`
  (`src/ui/videos/VolumeControl.vue`, `set-volume`). Keyboard shortcuts exist in the Unison Player only; keys pressed on
  a card's volume slider stop there.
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
- Single unit test: `pnpm vitest run tests/unit/core/sync/engine.test.ts -t "<name>"`.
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
- **SyncEngine** (`src/core/sync/engine.ts`) keeps a single timeline in main-video time; each synced video maps to it as
  `local = timeline − offset`.
  - User actions on any video move the timeline; everyone else is aligned to it.
  - The main video drives the timeline clock; the others are drift-corrected by nudging `playbackRate` (±5 %), or by
    seeking when off by more than 1 s (0.25 s for players that reset the rate).
    Tabs report their time through `PlaybackClock` (`src/core/timing/playback-clock.ts`): Firefox moves `currentTime` on
    only every 40 ms, as much as the drift that starts a correction, so videos 33 ms apart were sped up and slowed down
    by up to 4 % now and then (heard, and pictures uneven for seconds). The furthest of the latest readings is within 3
    ms.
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
  and side panel both mount `src/panel/App.vue`; the player tab mounts `src/player/PlayerApp.vue`.
- Directories in `src/` follow where code runs, and group files by feature inside. `src/core` holds the shared contracts
  (`protocol.ts`, `types.ts`) and logic without extension APIs, by topic: it imports from nothing outside it.
  `src/content/page-world` is installed in the pages' own (MAIN) world, `src/player/pictures/worker` runs in the player's
  workers (the page uses `painter.ts` as well), `src/panel` is only for popup and side panel, `src/ui` is shared with the
  player. Import with `./` from the same directory or below, otherwise with `@/`. Keep `components`, `composables`,
  `hooks` and `utils` directories out of the top of `src/` for own code: WXT auto-imports from them.
- `src/core/sync/engine.ts` (`SyncEngine`) is pure: time and side effects come only through its `io`
  (`now`/`apply`/`changed`). Unit tests drive it by mutating the module-level `now` in
  `tests/unit/core/sync/engine.test.ts`. Engine changes need unit tests.
- Naming: in code the main video is `anchor` and synced videos are `follower`s. Follower time =
  `timeline − offset`, and `offset === null` means "awaiting offset". In the UI, always say "Main video" /
  "Synced videos", never use reaction/movie wording. "Offset" is internal only: never show it in the UI. Use
  "Starts at" (or variants such as "Starts 1s later", "Start time", "Awaiting start").
- `Hub` (`src/background/hub.ts`) routes messages and tab events, and owns what its parts read: `Bindings` finds the
  participants' videos again, `Players` opens, closes and hands over players, `Highlights` outlines videos in their
  pages, `viewState` (pure, `view.ts`) builds what the UI shows.
- New UI actions go through four places: the `UiMessage` union in `src/core/protocol.ts`, `Hub.onUiMessage` in
  `src/background/hub.ts`, `send(...)` in `App.vue`, and the component emits
  (`VideoList.vue` → `ParticipantCard.vue` → `OffsetControl.vue`). Card buttons live in `src/ui/actions/`; each
  place passes the ones it needs into the card's `#actions` slot.
- `src/content/video/controller.ts` tells user actions apart from its own commands. A user seek emits on `seeking`,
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
- Content time, seeks, plays and pauses go through `Media` (`src/content/video/media.ts`): the element, or a page-world
  adapter (`src/content/page-world/page-media.ts`, MAIN-world content script, synchronous DOM-event protocol in
  `src/core/page/media-protocol.ts`). Adapters (`src/content/page-world/adapters/`): Netflix (setting `currentTime`
  breaks it, M7375; its element plays a "playgraph" with played ads stitched in, `PlaygraphClock`; API
  `netflix.appContext.state.playerApp.getAPI().videoPlayer`, times from timers that hidden tabs throttle), Disney+ (`disney-web-player` ancestor's `mediaPlayer`
  and `stateStore`; element timeline rebuilt per seek, `AnchoredClock` anchors at store updates), Avia/Paramount+
  (`video.player`: `contentTime`/`streamTime`/`isAd`, `PlaygraphClock`), Hulu (`DashPlayer.getSitePlayer()`,
  `getContentPlayerRef()` is a div around the video; element time is the content's) and `patched` (pages whose
  element has own `play`/`pause`/`currentTime`, Apple TV: called in the MAIN world, which the isolated world bypasses).
  Adapters with `state: () => null` only route commands. Plays through adapters can't see autoplay refusals:
  `checkBlocked` infers them. Endless durations (Hulu, Disney elements) fall back to the page's timeline slider
  (`src/content/video/timeline.ts`); caption/slider searches enter shadow roots (`src/content/page/shadow.ts`,
  `chrome.dom` for closed ones).
- Ads: `src/content/video/interruptions.ts` (page adapters, YouTube's `ad-showing`, visible ad labels/countdowns from
  `src/core/page/ad-labels.ts`, shorter duration; not for adapters that tell the content). Labels count only if seen
  with ancestors' opacity (Paramount+ fades its badge's container and keeps it) and while some video in the player plays
  (pause ads); not at all for adapters that tell the content (`tellsContent`). Captions in the page
  (`src/content/page/subtitles.ts`) need a caption word of their own in a name (`src/core/page/caption-names.ts`; titles
  are named "subTitle"/"subtitle" too) and no episode label; their text leaves out transparent copies and style sheets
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
- Unison Player (`src/player/`): `store/player.ts` is the store shared by player and edit mode (provided once, returned
  as `reactive`, so no `.value` through `usePlayer()`), put together from `arrangement.ts` (the shown layout and which
  video is in which slot), `layout-actions.ts`, `memory.ts` (per main video, handover), `saved.ts` and `playback.ts`. Pictures: `src/player/pictures/mirror.ts` opens `MIRROR_PORT`
  straight to the bound frame, `src/content/mirror/source.ts` answers with size and subtitles
  (`src/content/page/subtitles.ts`) and the picture: as frames packed on the GPU (`RawSender`, Firefox and Chrome, see
  below) where it can, otherwise as a WebRTC offer (`RtcSender`), which the rest of this paragraph is about. Its track comes from
  `src/content/mirror/poll-frames.ts`: it polls `new VideoFrame(video)` every 4 ms (`src/content/ticks.ts`: a blob
  worker's timer, as Chrome throttles a hidden silent page's own timers to one wake-up a second, which mirrored at 1 fps
  until the tab was heard; where the page's CSP blocks the worker, even for content scripts (YouTube), the page's timer
  plus ticks from the background over `TICKS_PORT`. Not from the player: drawing pictures delayed its timer by 16 ms or
  more several times a second, which skipped frames at 60 fps) and
  writes each frame once to a `MediaStreamTrackGenerator`, stamped by `FrameStamps` (`src/core/timing/stamps.ts`) from
  its media time on the wall clock, and repeats it every 250 ms while paused, as copies drawn into a canvas (on some
  machines Chrome passes a frame of the same decoded picture to the sender only once: a paused picture lost while the
  connection came up, or its encoding was off, never came). Don't go back to `captureStream()` (now
  only the fallback: Firefox, failed reads): it samples the element on a timer of its own (30 fps, or the rate it saw
  at start), which repeated every 4th frame of a 24 fps film and repeated or skipped others near the film's rate. The
  background is not involved in mirroring. Videos loaded from another origin without CORS (Streamable's CDN, in the
  iframe Blind Wave embeds) can't be read (`SecurityError`, the `cross-origin` notice): `src/content/video/cors.ts`
  probes the server with a CORS `fetch` (`credentials: 'omit'`) and, if it allows it, loads the element again as
  `crossorigin="anonymous"` through `VideoController.reload`, which treats the reload as Unison's own (no user event,
  no next episode, commands meanwhile applied once loaded) and puts back time, play state, rate and `preload`; once
  per element and URL, back as it was if the load fails. Hidden tabs get no `requestAnimationFrame`, which froze page-drawn
  subtitles (YouTube when muted, Vidstack players): while a mirror is open, the MAIN-world content script
  `src/content/page-world/animation.ts` runs a hidden page's frame callbacks from a timer and on `timeupdate`. Each
  `VideoTile` reports its device-pixel size (`Mirror.show`), the sink sends the largest as a `view`, and the source
  sizes, prices and pauses its encoding with `encodingFor` (`src/core/pictures/encoding.ts`). Codecs are ranked
  hardware-first via `mediaCapabilities.encodingInfo({ type: 'webrtc' })`. The player draws pictures into canvases
  (`src/player/pictures/picture.ts`: `MediaStreamTrackProcessor` → `FrameSchedule` in `src/core/timing/pacing.ts` →
  `drawImage` in the first `requestAnimationFrame` from when a frame is due), with `<video>` only as a fallback
  (Firefox's `mozCaptureStream`). The processor's frames and the canvas (`transferControlToOffscreen`) go to a worker of
  their own (`src/player/pictures/worker/track-worker.ts`), whose animation frames come on time whatever the player's
  page does: painted by the page, 20 ms of other work every 100 ms put 31 % of the frames of a 24 fps film off its
  6/7-refresh cadence, in the worker none, at the same CPU.
  `FrameSchedule` paces by the frames' RTP timestamps (`VideoFrame.metadata()`), not their arrivals, and holds them
  back by a lag covering the arrivals' spread (about 25 ms). Don't show pictures with `<video>` or a
  `MediaStreamTrackGenerator` in the player: with two or more WebRTC video sinks on screen, Chrome's viz
  `FrameRateDecider` halves the display rate (165 → 82.5 Hz), and a video shows frames unevenly as they arrive. Keep
  encoder reconfigurations rare (settled views, shrink only by half, even sizes): on Windows, odd H.264 sizes fall
  back to software, and recreating hardware encoders often can kill the page's own decoder (`PIPELINE_ERROR_DECODE`,
  keyed mutex).
- **Copies of videos (Firefox).** Where it can, the player shows a video of 1440p or more by playing it once more, muted and
  in step with the tab's (`CopyPicture`, `src/player/pictures/copy-picture.ts`), instead of having its pictures sent.
  Firefox shows that like any other video, and stops decoding the tab's after 10 s in the background
  (`media.suspend-background-video`): what is written below about its decoder doesn't apply then.
  - Videos fed through Media Source Extensions (YouTube and most other sites) get the same data as the page's:
    `installTap` (`src/content/page-world/tap.ts`, in the page's world from `document_start` on, Firefox only) passes on
    what the page appends to the `SourceBuffer` of the pictures, and what else it does to it (`CopyOp`), through a port
    the relay's frame hands to the player (`handToPlayer`). Files of 1440p and more are loaded once more by their URL.
  - What is buffered can't be read back, and the player is opened later. So the tap keeps what was appended (`Retainer`,
    `src/core/copy/retainer.ts`): from 10 s behind the video on, up to 128 MB for videos of 1440p and more, 8 MB for
    smaller ones. The former only are sure to be copied: with smaller ones, sending the pictures loses hardly any.
    `SegmentScanner` (`src/core/copy/segments.ts`) finds where in the stream (MP4, WebM), cut into pieces anywhere, a
    copy can begin. Nothing is kept of protected videos.
  - Never read a picture of a video whose copy is shown: once one was read, Firefox decodes that element's video for good,
    also in a hidden tab (`HTMLVideoElement::MarkAsTainted`), so everything is decoded twice, and two AV1 videos of 4K 60
    fps lost 7.6 % of the pictures. So the tab sends none until the player asks for them (`pictures`), which it does once
    the copy had nothing to show for 4 s although its video played. Videos read before (`read` in
    `src/content/mirror/source.ts`) get no copy until their page is loaded again.
  - The tab tells where its video is every 500 ms, and at once when that changes (`tellClock`,
    `src/content/mirror/copy-clock.ts`; times of day by `WallClock`). Told to play, a video only moves once its sound
    does, up to 200 ms later: until then it counts as standing still. The copy compares 30 of its pictures with that
    every 3 s (`requestVideoFrameCallback`): the soonest ones count (`lateness`), as Firefox tells up to 40 ms late
    about those of films, even with animation frames running meanwhile. When it is off by 15 ms or more, it plays faster
    or slower for about a second (`correction`), which nobody hears. More than a second off, it seeks to where the video
    will be by then, and starts once that got there.
  - Two copies of the same frame rate are put half a picture apart (`lateInBeat`): with 2 to 5 ms between their pictures,
    some of these came to the screen together and others didn't (jitter 3.0 to 3.9 ms at 144 and 165 Hz instead of 2.0;
    plain pages happen to be 6 to 8 ms apart). Only where the screen tells when pictures are due (`within`): at 60 and
    120 Hz all pictures of a video wait equally long for it, and a copy put into a beat that was only guessed was moved back
    and forth for good, losing more pictures.
  - Measured Dec 2026 as the table below, in Firefox's own settings (two videos of 4K 60 fps with sound, 3 runs of 18 s for each
    rate and codec, AV1 and VP9 with hidden pictures through Media Source Extensions, H.264 as files), plain pages in
    brackets: lost 117 of 95,000 (102 of 97,000), AV1 96 (78), VP9 13 (17), H.264 8 (7). Jitter at 60, 75, 120, 144 and
    165 Hz: 0.8, 3.8, 0.8, 2.2 and 2.0 ms (0.9, 3.8, 0.6, 2.3 and 2.3). 0.5 of a core (0.33), 1.8 % of the GPU (2.2), 950 MB
    (510). One inset in the other: 2 of 6,500 (3). One AV1 video: 1 of 5,400 (46). Sending the pictures of AV1 and VP9
    instead took 1.3 to 1.8 cores, 17 to 21 % of the GPU and 860 MB, and lost up to 7 %.
    One more run at 75 Hz lost 137 pictures of one video only, which got to the screen apart from the rest of the page
    (two changes within a refresh). Plain pages do that as well now and then (2 of 77 runs at 75 Hz, none at other rates),
    probably as Windows shows that video on a plane of its own. 6 more runs didn't show it again.
    The Firefox columns of the table below are of pictures sent, as for videos that can't be copied.
  - Not copied: protected videos, those fed from a worker or in `sequence` mode, tabs opened before the extension was
    installed, files in private windows, and all in the page player, which can't reach the hub the port comes through.
- Otherwise Firefox (no `MediaStreamTrackGenerator`/`MediaStreamTrackProcessor`) sends no WebRTC and runs no video encoder:
  `RawSender` (`src/content/mirror/raw-sender.ts`) sends each frame once, at the size shown, in a `RawFormat`
  (`src/core/pictures/encoding.ts`, BT.709 limited, laid out by `rawLayout`) the player named in `start` (`rawFormats()`
  in `src/player/pictures/picture.ts`): `rgtc` (luma in BC4 blocks, chroma in BC5, 0.75 bytes a pixel) where the
  player's WebGL 2 has `EXT_texture_compression_rgtc`, else `i420` (1.5 bytes). Each tick it checks `totalVideoFrames`
  (a hidden tab's own timers are throttled: same `ticks()` as Chrome) and takes a frame when it moved. `FrameGrabber`
  (`src/content/mirror/grabber.ts`) uploads the video to WebGL 2 (a GPU copy, also of 4K frames), scales it with a box
  filter (each pixel the mean of the source pixels it covers, as libyuv scales for WebRTC; mipmaps were visibly softer),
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
  fast pictures; flow control: at most 150 ms' worth
  of frames unacknowledged (`IN_FLIGHT_MS`, 9 at 60 fps, never fewer than 3), 2 grabs. Acknowledgements take 12 to 22 ms,
  but now and then up to 73 ms for all tabs at once: with 3 frames at 60 fps, each tab skipped a picture then. The
  player's worker tells tabs and page what it took in and showed every 45 ms at most (`tell` in `raw-worker.ts`, both
  browsers): told of each picture, two videos of 60 fps took 4 % more of a core, in threads woken up for nothing else. That and moving
  the frames' bytes to the relay (below) took Firefox from 128 to 116 % of a core at 60 Hz and from 144 to 129 at 165.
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
- Frames don't go over the extension port: Firefox keeps every port message in a `StructuredCloneHolder` in the
  sending process until a garbage collection, which a quiet tab rarely has (the tab grew by 130 MB/s, up to 7 GB).
  The content script posts them (`window.postMessage`, freed once sent, 1 ms a frame instead of 10) to a hidden
  extension frame in the page (`FrameRelay`, `src/content/mirror/frame-relay.ts`, in a closed shadow root; `relay.html`,
  web-accessible in Firefox), moving their bytes (copied, they took each tab's main thread 1.3 % more of a core), which
  passes them to the player through a `MessagePort`. Firefox runs that frame in the
  page's process, on its main thread, and posting a frame to another process copies it there (3 to 4 ms a 1440p I420
  frame): a worker of the relay (`src/entrypoints/relay/worker.ts`) owns the port, the frames are moved to it for
  nothing. The player (`relayPort` in
  `src/player/pictures/relay-port.ts`) offers that port to a shared worker (`public/frames-hub.js`, plain JS at a fixed
  URL) under a token it sends in `start`; the relay claims it with the token in its address. Extension frames in web
  pages get no `getBackgroundPage`/`getViews`, hence the hub. The tab announces the relay (`relay` event) with its first
  frame; frames go over the port until the relay loaded, and for good if 3 frames sent through it in 2 s got no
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
- `RawSender`'s clock (`ticks`, at a `Pace`, `src/core/timing/pace.ts`) looks for a new picture every 8 ms up to 30 fps
  and every 4 ms above. While the video is paused or its picture isn't shown it rests for 200 ms at a time, and events
  and views wake it: that is what paused videos save, also in Firefox (18 → 8 % of a core).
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
  Bitmaps are drawn 32 ms after they came up at best (60 fps; a film's 23.5); the tab holds them back for most of it
  (see below).
  Keep WebRTC's separate timing. On Firefox, forcing GPU completion, flushing every upload or drawing immediately
  didn't reliably improve the screen cadence.
- **Scope: one monitor.** The player is built for and measured on the primary (or only) screen for now, at the common
  rates of 60, 75, 120, 144 and 165 Hz. What a slower second screen on Windows needs (a limit on how often the page
  changes, fades in steps, Firefox's "Smoother pictures" option) and what was found out about it is on the branch
  `feat/secondary-monitor`, in its last commit. Don't add such logic here.
  Measured there Dec 2026 (4K 60 fps with sound, tabs hidden, player in full screen, 2 to 3 runs of 20 s each; jitter: how
  far the moments pictures reach the screen are from an even 60 a second, in ms, plain pages with the same videos in brackets):

  | Hz | Chrome, H.264: two | one | VP9: two | one | Firefox, H.264: two | one | VP9: two | one |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | 60 | 0.7 (1.1) | 0.3 (1.2) | 0.8 (0.7) | 0.5 (0.3) | 1.1 (1.0) | 1.0 (1.1) | 1.0 (1.0) | 0.7 (1.0) |
  | 75 | 3.8 (4.2) | 3.8 (4.2) | 4.7 (6.2) | 4.2 (4.8) | 3.8 (3.8) | 3.9 (3.9) | 3.9 (3.8) | 3.9 (4.4) |
  | 120 | 2.3 (2.9) | 2.5 (2.8) | 2.7 (3.5) | 1.7 (2.3) | 1.4 (0.7) | 0.9 (3.2) | 1.4 (0.6) | 0.7 (2.1) |
  | 144 | 3.0 (4.3) | 2.6 (2.8) | 2.7 (4.8) | 2.3 (2.5) | 2.2 (2.3) | 2.4 (3.4) | 2.5 (2.1) | 2.2 (2.4) |
  | 165 | 2.6 (3.6) | 2.3 (2.5) | 2.5 (4.8) | 2.1 (2.3) | 2.5 (2.1) | 2.2 (3.6) | 2.4 (1.8) | 2.0 (2.2) |

  Even pictures have 3.8 at 75 Hz, 2.0 at 144 and 1.7 at 165, as 60 doesn't go into these. Lost: Chrome's player 17 of 60,000
  with H.264 and 11 of 36,000 with VP9 (plain pages 37 and 149), Firefox's 44 of 84,000 and 42 of 38,400 (29 and 10). Two
  videos took 0.7 to 1.1 cores in Chrome (plain 0.3 to 0.4) and 1.9 to 2.4 in Firefox (0.2 to 0.4), 5 to 11 and 13 to 26 % of
  the GPU (0.2 to 5 and 2 to 3; one VP9 video alone 24 to 30, plain 12, as the GPU runs at a lower clock then), on an
  i5-12400F with an RTX 3060. Sites serve 4K in VP9 or AV1, so measure with these too: Chrome decodes them differently.
  These VP9 clips have no hidden pictures, sites' videos do. With them, two videos lost 3 of 12,000 pictures in Chrome's
  player, with less jitter than plain pages at every rate (which lost 252), and in AV1 next to VP9 8 of 12,000 (20). Firefox
  isn't on par there, least of all with 4K AV1 (7 % lost, see below).
  Other jitter and losses given below were measured in full screen on a second screen of 75 Hz next to a primary one of
  165 Hz, unless they name a rate: take them for comparisons between builds only.
- **All pictures of the player are drawn together.** Each change of the page has the browser put it together once more, on
  the thread of the GPU process that also handles video decoding and the tabs' WebGL. So:
  - `Beats` (`src/core/timing/beat.ts`): all pictures of the player are drawn by one worker (`showInWorker`), those of
    the same rate, or a whole fraction of the fastest one's, in the same animation frame.
    Wrap-arounds are what loses pictures there: moved past the edge of the time they may be shown at, all pictures of a
    video slip by one, for good, and one gets lost. The beat of the leading video goes on by an estimated period, and
    wandered to that edge within a minute (11 slips in 15 minutes of Firefox, 1 in 27 of Chrome, in a plain page none).
    So it is taken back to where it was put (`HOME_RATE`), moves only for savings that add up (`WORTH`), and pictures may
    go 6 ms past the edge on either side before they turn (`TURN_AFTER`). When the leading video's beat moves, the others
    go along by as much (`travelled`) instead of to the closest of their own pictures. `beat.test.ts` plays five minutes
    to check it.
  - After a hold-up of the player's worker (10 to 30 ms, a few times an hour), `Painter` shows the picture before the
    latest one due, where the screen has refreshes to spare (`Beats.spare`), instead of leaving it out.
  - A video of 60 fps is in step with a screen of 60 or 120 Hz, which really runs at 59.95 or 119.99: they drift against each
    other, and now and then pictures fall due right at a refresh. Going by that alone, they slipped back and forth for a
    moment, losing one each time (simulated with 0.15 ms of noise: 11.7 a minute at 60 Hz, 2.9 can't be avoided). So `Painter`
    keeps to its step until they are due clearly past it (`IN_STEP`, `SLIP_MS`): 2.8 a minute.
  - The stage (`showOnStage`, `src/player/pictures/useStage.ts`, `src/player/pictures/worker/stage-screen.ts`): with two
    or more pictures, one canvas under the tiles shows them all, drawn by the pictures' worker. In canvases of their
    own, two pictures drawn at once still reached the screen a refresh apart now and then (0 to 24 times in 40 s, 40 in
    12,134 pictures; none in 12,128 on the stage), as Chrome's compositor takes each canvas for a source of its own.
    Details below.
  - The canvases are drawn in a task right after the animation frame (`afterwards` in `raw-worker.ts`): Chrome's
    compositor waits for canvases drawn there, but not for those drawn in a worker's animation frame, which showed one
    of two pictures a frame of the compositor's later. All of them are drawn in the same task: with one each, the
    compositor's messages for the canvases came in between, one canvas had nothing new to answer with and missed its
    turn, and the page changed twice (3 % of the pictures).
  - Where they leave some refreshes out and ticks are long (75 Hz), pictures are drawn 3 ms after the animation frame
    (`DRAW_DELAY`, Chrome). Drawn at once, a page came just in time for Windows' compositor to take it for the next
    refresh, or just too late: those of a single video got to the screen one refresh after they were drawn for some
    seconds, then two, back and forth (jitter 4.3 to 5.8 ms, now 3.9, plain playback 4.2 to 4.5). At 120 Hz, that lost
    pictures (7 to 13 of 3,600); at 60, 144 and 165 Hz it made no clear difference.
  - Tried and left: canvases of the page's own, painted together from the worker's messages (one frame of the
    compositor's for both, but jitter 6.6 ms instead of 4.5 and 8 ms later).
  - Films (below 40 fps) keep their own moments.
  - Everything else that changes in the player counts as well: the playhead moves 4 times a second at most, not at all
    while the controls are hidden. Think of this before animating anything while videos play. An e2e test checks that the
    page of a player left alone doesn't change at all.
  - The page player shows each mirrored picture in a frame with a worker of its own, next to the page's video: those
    aren't drawn together.
- The stage: tiles describe their picture (`useStaged` in `VideoTile.vue`: id, opacity, corners), `useStage` in
  `LayoutCanvas.vue` adds their places (whole device pixels, `src/core/layout/stage.ts`) and sends the arrangement to
  the worker, which answers with the pictures it shows (`staged`). Only then do their tiles turn transparent and their
  own canvases invisible. A picture that leaves the stage goes back to its canvas the same way, and the stage keeps
  showing it until the page switched. The own canvases stay for a single picture (handing a bitmap over costs no
  drawing), WebRTC and the page player.
  - `BitmapStage` draws bitmaps, `PackedStage` (`src/player/pictures/worker/packed.ts`) packed frames (Firefox, Chrome
    without a GPU): these are uploaded to the stage's own WebGL context while it shows them. Contexts share no textures,
    so the latest frame's bytes are kept, to be uploaded again when its picture moves to the stage or back.
  - As the stage is below all tiles, slots are cut out (`cutOut`, a `clip-path`) where a picture on the stage covers
    them: the subtitles of a film would show over an inset otherwise.
  - `BitmapStage` draws front to back (`destination-over`) and cuts rounded corners out of each picture with a small
    mask before the next one goes under it. Don't clip there: one `clip()` for corners of 10 px took 8 % of the GPU
    instead of 5.6 (as much for the corners alone), and Chrome doesn't smooth clips in workers. A pattern as the fill of
    a rounded shape held on to 4 GB of the GPU's memory.
  - Send an arrangement only when it differs (`unchanging` in `useStage.ts`): the hub's state comes 4 times a second and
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
  - The call names the picture drawn: the next one may be on its way already, and the one after it isn't meant. It comes
    after every draw, also when the player has the next picture already (0 then), for `keep` below.
  - Below 45 fps or so, the next picture hasn't come up by then. Such pictures, and any not called for, are held back for
    as long as the player asks in its acknowledgements (`FrameSchedule.hold`): read 6.5 ms before they are drawn, those of
    all tabs together. Read when they come up instead, two 4K videos had a jitter of 5.35 ms, a plain page has 4.64.
  - The texture isn't free before the next picture came up either, as the video shows it until then. Read sooner than that,
    the decoding started whenever that was: 3 to 8 ms before the next page in 11 of 12 runs with one video at 120 Hz, or
    11 to 15 in others, for a whole run. Of the pages less than 12 ms after it, 15 to 60 % came late at 120, 144 and
    165 Hz, of later ones 0 to 5 %. So pictures of 45 fps or more are held back a frame and 8.5 ms (`DECODING`), and it is
    always the reading that decides. Jitter with one video at 120, 144 and 165 Hz: 2.95, 2.84 and 2.41 ms instead of 3.9,
    3.3 and 3.4 (plain playback 2.93, 2.93 and 2.52), for 8.5 ms more behind the sound. Drawn 8.2 ms sooner instead (the
    same place between two pictures): 4 to 4.3 ms and pictures lost, as calls came before the picture did.
  - With VP9 and AV1 that wasn't enough: their decoder has 14 textures, of which most videos need 3 for references. Chrome
    reads as many as 4 pictures ahead at once (`kVideoDecodeBatching`, `DecoderStream::ReadFromDemuxerStream`), and with
    textures to spare all 4 were decoded in one go, each fourth time the video moved on: 15 to 30 ms of the GPU's time. With
    `keepMoving` that is right at the screen's refresh, just as the player's page is handed over (plain pages show the
    picture first and have a whole refresh until the next one). At 60 Hz, 28 to 36 % of the pages handed over within
    0.75 ms after such a batch were lost and 5 % of those up to 12 ms after it; at 144 Hz most of them came late. H.264
    needs nearly all of its textures and decodes one picture for each it gets back.
    So the tab keeps the latest 4 pictures (`RawSender.keep`, `KEPT`) and closes the oldest one when the player calls: the
    decoder has no textures to spare, and decodes one picture right after each page. It gets all of them back once the video
    pauses or seeks, or no call came for 100 ms. A video short of textures stands still at a picture for 60 ms or more: it
    gets them back then, too, and one fewer is kept from then on (`checkBehind`). Starting with 10 on purpose, H.264 and AV1
    settled at 6 after four such stops of a moment, so 4 leave a margin. Kept 2, 3, 4 or 5 pictures: 2 lost some at 75 Hz,
    the others did the same, and H.264 did as well with them as without.
    One 4K 60 fps VP9 video lost 0 of 7,200 pictures at 120, 144 and 165 Hz (38 of 7,200 before, 1 in plain pages), with
    a jitter of 1.69, 2.27 and 2.09 ms (3.03, 4.42 and 2.94 before, plain 2.32, 2.52 and 2.25). One in AV1 at 60 and
    144 Hz: 0 of 2,400, 0.41 and 2.25 ms (before 29, 3.07 and 5.79; plain 2, 0.43 and 2.53).
    Tried and left: looking at the video, which moves it on, only right after a page and in between only where Chrome would
    skip a picture otherwise. About a third of the batches still started in between, 7 pictures were lost in 15 s at 60 Hz,
    and it depended on where the pictures were relative to the pages.
  - Tried and left: other times to hold pictures back (between 4 and 21.5 ms), freeing them later than they are read
    (H.264), and reading each a fixed time before the animation frame expected to show it. That one comes 12 or 18 ms after
    the one before (165 Hz), so in half of the cases it got in the way of the page before.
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
- In Firefox, pages miss their turn on the screen, mostly as reading a video changes how Firefox shows it (copies of videos
  are never read, see above). What makes that happen less often:
  - What holds pages up is Firefox's decoder. It works on the same D3D11 device, so in the same queue of commands, as
    the compositor (`ReuseDecoderDevice`). Plain pages show the decoded textures themselves (zero copy), but the first
    time WebGL reads a video, `GpuProcessD3D11TextureMap::GetSharedHandle` turns that off for good, and from then on
    each decoded picture is copied (`CopyDecodedVideo`), whether it is decoded yet or not: the copy waits for the
    decoder on the GPU, and a page put together right after it waits behind it. No extension can switch that off
    (see "What it takes" below), and all other ways to read a video (`VideoFrame`, `createImageBitmap`) go through the CPU (Firefox 162; with H.264
    every fourth picture is copied before it is decoded, with VP9 all are). So the player can only choose the moment,
    at the rates that leave a choice: `Beats.place` moves the leading picture's beat to where pages come most evenly,
    for all videos together, by when each picture came up in its tab (`RawFrame.up`, about 2 ms after the copy). What
    counts is when the page is put together: Firefox does that at the tick after the one its canvas was drawn at.
    `WAITS` tells how many pages come late by how long after a picture came up that is, measured with two videos of 4K
    60 fps, one in full screen with the other inset, on the primary screen (each page matched to its refresh): right at
    the hand-over of the next one 60 % at 165 Hz, 50 % at 144 and 4 % at 120, none at 60 and 75 Hz (`ROOMY`: the moment
    doesn't matter there), in the 5 ms after it up to 8 %. Measured again with VP9, it was the same within 0.5 ms. The
    exact ticks count: at 120 Hz there are only two moments to choose from. Two tabs come up 6 to 8 ms apart in nearly
    all runs (probably as Firefox starts sound in steps of 10 ms), so hardly any moment is free of both. Moving the
    second video by those 7 ms once didn't help: 10 runs were no better on average, and the one in which both came up
    together lost 29 pictures, probably as the decoder has both to do at once then. A video that plays alone has a
    table of its own (`WAITS_ALONE`): the GPU runs at half its clock then (P3, 900 MHz instead of 1700). Pages put
    together 10 to 13 ms after a picture came up lost 1 % of them at 144 and 165 Hz, always a few before a keyframe (10
    to 50 times the bytes, so decoding it takes long), those 3 to 9 ms after it 0.05 %. What is left of it are pictures
    with many bytes, which hold up all pages for up to 36 ms. The player drew all of the lost ones in time. At 60 Hz
    there is one moment per picture, which goes through all of them every 20 s (59.95 Hz). A single H.264 video of 4K
    lost 40 to 50 % of the pages put together in the 6 ms after a copy right behind a keyframe, and 0.04 % of the
    16,000 others: 2 pictures in 20 s, with VP9 1, on top of the slips.
    Sites' VP9 and AV1 have hidden pictures, which come in one packet with a shown one: two in about every 13th packet
    with libvpx's two passes, up to five in every 16th with libaom. These are decoded in one go, in 10 to 30 ms at 4K, and
    hold up pages for that long, whatever the moment. Lost at all five rates, two videos side by side: such VP9 239 of 40,800
    pictures (plain 8 of 12,000), AV1 868 of 12,000 (plain 27), AV1 in 1440p 88 of 12,000 (plain 9). A single 4K AV1
    video lost 93 of 2,400 at 60 and 144 Hz (plain 7). Moved through all moments, it lost 2.5 to 3 % at the best ones and 4 to
    6 % at others: too little to have a table for it, and nothing tells the tab about such packets.
    With both videos' pictures coming up at the same moment (1 of 20 starts), 14 to 33 of 2,400 were lost, in any codec,
    as both decoders are at work then. Tried and left: having one of the videos go on 7 ms later, by 1 % less speed for
    0.7 s. Firefox stretches the sound then, which has the video's pictures come up unevenly (SD 3 to 6 ms) for seconds, and
    ends up anywhere: 0.2 ms apart once.
    What it takes is a device of the decoder's own: `gfx.direct3d11.reuse-decoder-device` off in `about:config`, then a
    restart. Measured Dec 2026 on the RTX 3060 with the player unchanged, two 4K 60 fps videos at all five rates: AV1 183 of
    88,900 lost (plain pages 84 of 31,200), such VP9 2 of 12,000 (2), H.264 2 (2), with the jitter of plain pages (AV1 at
    165 Hz 2.0 to 3.1 ms instead of 8.9, plain 2.4 to 2.8). Plain pages take 3 to 5 % of the GPU then instead of 2 to 3, as they copy pictures as well.
    An extension can't get there: `DeviceManagerDx::CreateDecoderDevice` gives the compositor's device to all decoders
    asked for with hardware WebRender on, and others don't decode in hardware. Firefox's blocklist has the setting off for
    Intel's Gen12 graphics (and newer ones, by driver) already, so the player should do as well there (not measured). On AMD Firefox
    ignores it (all versions since 115), as separate devices crashed the drivers.
    When the videos' pictures come up wanders by 1 to 3 ms within seconds from when they are due, so the beat keeps its
    distance from the former, glides to better moments close by (`GLIDE`), and moves to others once the savings summed up
    are worth it (`WORTH`), at once while the videos start. Before, the share of late pages was up to 25 % for seconds.
    `performance.timeOrigin` of two processes was up to 1.3 ms apart, differently each time, so these times go by
    `WallClock` (`src/core/timing/wall-clock.ts`), steady to 0.1 ms.
  - Packed frames are uploaded 4 ms after a draw (`uploadLater` in `raw-worker.ts`): as they came they held up draws,
    right after a draw they got to the GPU before it.
    There are textures for all frames that wait (`Uploads`; 2 to 4 sets at 60 fps), and a frame that can't be drawn is closed.
    With room for 5, one that found none was lost and could take textures afterwards that never came back.
    Not explained: in 1 of some 20 runs at 60 Hz before that, the second video alone lost 145 of 2,400 pictures, each time
    with the one before staying up for two refreshes, more and more often for 8 s until both videos slipped by a picture,
    twice. A player with 3 sets left does just that in a simulation, but 44 logged runs of that build never had fewer than 5.
    Since then, 45 runs of 40 s lost 0.03 % more pictures than can't be avoided (plain pages 0.05), always of both videos.
  - `SteadyFrames` (`src/player/pictures/worker/steady-frames.ts`): a worker gets its animation frames through the
    parent's background thread, which passes the frames' messages too, so a fifth of them came 3 to 6 ms late. A timer
    runs those. Its ticks follow the times the browser tells: Firefox's clock slips by 2 ms every other second in one of
    five runs or so. Timers going on from the ticks they ran themselves stayed off the screen's ticks from then on, and
    the shortest time between two ticks taken as their length was wrong for up to the whole run after one told late (2.0
    → 1.3 % on average without such runs). It also tells ticks in turns too early and too late at times (5.5 and 6.6 ms
    apart), so their length comes from two at a time: taken from single ones, all pictures were drawn off the ticks for
    a whole run (10 % lost). Chrome uses it as well, where it makes no difference.
    The slips come from how Firefox counts (`D3DVsyncSource`): it adds up the rate Windows names, which is the round 75 Hz at
    times where the screen has 74.9, and corrects that once it is 2 ms off. So ticks are told up to 2 ms before they are
    there. Timers standing in 1 ms after the told time then drew some pictures before the tick and others after it, a
    refresh apart on the screen (drawn 3 to 4 ms early: 82 to 90 % came a refresh sooner; 1 ms or more after the tick:
    none). It lasts for the whole run once it is so: 10 % of the pictures lost at 75 Hz. So timers go by how soon after the
    told time the soonest quarter of the ticks comes (`early`), which is within half a ms of the tick on average.
    They wait for at least a quarter of a tick (`GRACE_SHARE`): with 1 ms, 75 Hz still lost 0.4 % of the pictures (0.03 with
    it), and at 60 and 75 Hz drawing that much later costs nothing.
    Waiting longer (3 ms) keeps pictures from being lost as well, but drawn 2 ms or more after the tick, at 120 Hz and more
    8 to 14 % of the pages came late instead of 2.5 to 4.
  - The bytes of packed frames are freed as soon as they are done with (`PackedFrame.close`): left to garbage collection, 200
    MB a second had Firefox stop the worker for that three times a second, for up to 7 ms. With the pictures due then,
    30 of 4,800 were lost at 144 Hz (logged), 4 without.
  - The pulse (`setPulse`, `src/player/pictures/pulse.ts`): while a video of 40 fps or more leaves refreshes of the
    screen without a change, a dot of 2 × 2 pixels changes at every refresh. Changes of a page take one or two refreshes
    to the screen, by whether Windows' compositor was at work just before. Next to a program capturing the screen every
    33 ms (GDI's `BitBlt`, as programs for ambient light do), every other picture came a refresh sooner in stretches of
    1.6 s: a jitter of 2.9 ms at 120 Hz on a page with nothing but two canvases, with the pulse 0.3 (plain videos have
    0.5, they go their own way). It costs 0.1 to 0.2 of a core and a fifth of the GPU's load, as the page is put
    together once more each time (0.1 ms, however small the dot). So it stops at 144 Hz (`leavesPulseRefreshes`): two
    H.264 videos had a jitter of 0.9 and 2.2 ms with it at 120 and 144 Hz (2.4 and 3.0 without). At 165 Hz it was about
    2.8 ms with and without, and VP9 with hidden pictures lost 16 of 5,398 with it against 2. Only with the decoder on a
    device of its own it helped there, too (1.7 ms against 2.6). All of these did: changing the dot in animation frames,
    moving it, fading it; the last two leave the page's thread alone. The moment of drawing (0 to 7 ms after the
    animation frame) makes no difference to it. Not in Chrome: an animation made its pictures less even (3.0 → 4.4 ms),
    and its plain videos have the same pattern.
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
- The player shows the frames with `RawPicture` (`src/player/pictures/picture.ts`) and its worker (`raw-worker.ts`),
  which gets the relay's port itself: each frame is uploaded to WebGL textures before it is due (one set of planes per
  frame waiting, so showing one is only a draw), converted on the GPU and paced by the shared `Painter`
  (`src/player/pictures/worker/painter.ts`) in the worker's own animation frames. Nothing is read back. All pictures of
  a page share the worker (`showInWorker`).
- A hidden player (`document.hidden`) reports empty views (`useMirrors` in `src/player/pictures/mirror.ts`): tabs stop
  sending (Chrome: encoding) once the shrink delay passed, and start again at once when it shows.
- The player's playhead (`usePlayhead` in `src/player/store/player.ts`) moves in steps on a timer: by a device pixel of
  a timeline as wide as the window, or a second, and at most 4 times a second, and rests while the controls are hidden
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
  in `src/player/pictures/frames-host.ts`), which runs `raw-worker.ts` on a canvas of its own and takes the frames from
  the hub under the picture's token itself: content scripts can't start the extension's workers (a worker URL resolves
  against the page) nor reach its shared worker. Don't hand the page player's canvas to such a frame's worker instead
  (`transferControlToOffscreen` and `postMessage`): Firefox drew it, but showed the new pictures only while the page
  around it repainted (2 to 3 s of controls fading, then a still). Tiles move pictures with `moveBefore` (`place` and
  `clear` in `frames-host.ts`), and a frame picture no tile shows waits in the player's root (`park`): a frame taken out
  of the page reloads, and its relay is gone then. A keyed handshake transfers a private port for worker messages.
  Replying directly to the page would reveal Chrome's stable extension id in the message origin.
- While a page player is subscribed, the hub decorates its tab through the top frame's agent (`decorate-tab`,
  `src/content/page/tab-look.ts`): title "Unison Player in {page title}", favicon composed as an SVG
  (`src/core/page/tab-icon.ts`) from Unison's icon and the page's favicon, fetched by the background into a `data:` URL.
  Undone on the player port's disconnect. The hub strips the prefix and keeps the old favicon of decorated tabs, so
  cards show the page's own.
- The page player's entry is a content script with `registration: 'runtime'` that nothing registers (the hub injects
  it with `executeScript`), not an unlisted script: WXT's dev mode reloads the whole extension on changes to unlisted
  scripts, which the player's code is part of, and that ended the player tab's HMR.
- One player at a time, enforced by the hub: players subscribe with `player: { embedded }`, `ViewState.player` names
  the open one. Switching asks the old player for its state (`handoff` → `player-state`), closes it (`tabs.remove` or
  `close-page-player`, no unload prompt since `handedOff`), and sends the state to the new one before its first
  `state` (`restore`, via `storage.session`). Protected videos: `PlaybackReport.protected` (`mediaKeys` or
  `encrypted`), kept as `ParticipantRecord.protected`. e2e: `?drm=1` sets Clear Key media keys on the fixture.
- Layout geometry, snapping and slot bookkeeping are pure in `src/core/layout/`; saved layouts, drafts and undo live in
  `src/player/store/library.ts`. Both are unit-tested. `order[i]` is the video of slot i (null = empty slot):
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
- Firefox has no Chrome-style side panel (the sidebar is used). Pictures it sends go to the player uncompressed, about
  1.5 bytes per pixel shown per frame: larger or faster pictures than the byte budget allows (1440p at 24 fps fits,
  4K at 24 fps doesn't) are sent smaller. Without WebGL 2 it falls back to `mozCaptureStream`, which silences the
  element, so the content script plays the captured sound back in the tab.
- In Firefox on Windows, videos of 4K 60 fps in AV1 or VP9 that the player can't copy lose pictures (7 % of two in AV1, 4 % of
  one, 0.6 % with VP9): reading a video has Firefox copy each decoded picture in the queue its pages wait in, too. That concerns
  tabs opened before the extension was installed, videos read before (once a copy failed), and the page player.
  With `gfx.direct3d11.reuse-decoder-device` off in `about:config` (and a restart) they lose no more than plain pages. Firefox
  ignores that on AMD graphics, and an extension can't set it.
- Firefox keeps up to 128 MB of what a page appended to a video of 1440p or more, and 8 MB of others, whether it is in Unison
  or not, and the player buffers it once more. Files of 1440p and more are loaded twice while the player shows them.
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
- Player shortcuts are declared with TanStack `defineAppHotkeys` in `src/player/composables/hotkeys.ts`; show them with
  `useShortcut()` (`<Tip :shortcut>`, `DropdownMenuShortcut`). Reka menus handle keys on `window`, after the
  document listeners, so player shortcuts pause while a menu is open (`useMenuOpen`); dialogs get an exclusive
  `HotkeysProvider` scope in `PlayerRoot.vue`.
- The player is always dark (`<html class="dark">` in `src/entrypoints/player/index.html`).

## Testing quirks
- Unit tests mirror `src/`: `src/core/sync/engine.ts` is tested by `tests/unit/core/sync/engine.test.ts`. What
  several of them share is in `tests/unit/helpers/`.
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
  encoder stats need logging from `src/content/mirror/rtc-sender.ts`.

## Store images
Chrome Web Store promo tiles (440×280, 1400×560) and screenshots (1280×800) are Vue scenes in `promo/` that render
the real UI (`src/panel/UnisonPanel.vue`) with mock state. The README shows transparent renders of both themes
from `docs/images/{dark,light}/` (`<picture>` by `prefers-color-scheme`), and its service pills under the description
come from `docs/images/{dark,light}/services/`. `--docs` copies renders there, as mapped by `docsFolders` in
`promo/scenes.ts`; `--docs` alone renders all of them in both themes.

```sh
pnpm promo                        # live preview of all scenes at http://localhost:4518
pnpm promo:render                 # promo/out/dark/*.png
pnpm promo:render --theme light   # promo/out/light/*.png; pass scene ids to render only those
pnpm promo:render --transparent    # promo/out/dark-transparent/*.png: no page background (alpha), for the README
pnpm promo:render --pills          # promo/out/dark-pills/<service>.png: each service pill (2x, alpha), for the README
pnpm promo:render --docs           # every README image (docsFolders), both themes, copied into docs/images/
```

- Texts, titles, times, offsets and the player's saved layout: `promo/content.ts`. UI states per step and the
  player's storage: `promo/states.ts`.
- The player scene shows the real `PlayerApp` in an iframe (`promo/player.html`). `promo/vite.config.ts` swaps
  `wxt/browser`, `src/player/pictures/mirror.ts` and `src/player/pictures/picture.ts` for `promo/mocks/` (fixed state,
  in-memory storage, stills as pictures): keep the mocks in step with those modules' exports. The page is laid out at
  `playerStage` (`promo/content.ts`, 16:9) and scaled down, and `promo/player.ts` hides the control bar's video menu,
  too wide for it. The page sets `data-ready` once its pictures show; the renderer waits for it. Code shown in the
  promo can't rely on WXT's auto-imports.
- Scene list and sizes: `promo/scenes.ts`. `promo/scenes/Banner.vue` adapts to any size with container queries.
- Video stills come from `promo/assets/reaction.jpg` and `promo/assets/movie.jpg`. Replace them to change every scene.
- `ElementHighlight` tracks a real control, keeping its outline and optional cursor attached as the UI changes.
- Popup scenes anchor enlarged `ExtensionPanel` components below the browser toolbar. The sync guide shows starting
  the movie while the main video plays, with `SyncLink` connecting the timestamp and play button. Adjust layouts in
  each scene's styles.
