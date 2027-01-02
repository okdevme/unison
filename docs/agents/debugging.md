# Debugging and measuring

## The hub
- The hub is `globalThis.unison` in the service worker console, and for driving state in tests. Build a session there: candidate ids are in
  `unison.frames` (tab → frame → candidates), then `await unison.add(tabId, frameId, candidateId)`; the first one
  added is the main video.
- Reloading the extension leaves the session paused: once `unison.engine.isConnected(id)` holds for every
  participant, resume with `unison.engine.play(); unison.updateTimer()`.

## Real sites
- Streaming tabs: read their state from the service worker with `chrome.scripting.executeScript({ world: 'MAIN' })`.
  This is also the way to get source-side truth without disturbing a hidden tab (no CDP focus emulation), e.g.
  `getVideoPlaybackQuality()` or polling `new VideoFrame(video).timestamp`. Netflix's tab title tells the episode.
  Reloaded tabs land on detail pages (Hulu: the series page, whose preview video is a candidate too) or need a click
  to play.

## Hidden tabs
- DevTools focus emulation (Playwright, chrome-devtools-mcp) keeps every tab `visible` and disturbs a source tab's
  timing once it is inspected: measure mirroring from the player.
- To measure mirroring with a really hidden source tab, launch Chromium yourself with `--remote-debugging-port` under
  `xvfb-run` and drive it over raw CDP, which doesn't change visibility (create source targets in the foreground once,
  then open another: media of tabs never shown doesn't load; reach `unison` through the service worker target whose
  manifest name is Unison). Outbound `getStats()` in the source frame shows codec, size, fps, QP and
  `qualityLimitationReason`. Chromium without a GPU has no hardware encoders, so real encoder behaviour needs a desktop
  Chrome.
- Hidden source tabs make frames current unevenly (picked up 28 to 60 ms apart for a 24 fps film), and playback
  starts with a burst: `FramePacer` must cope with both (see `tests/fixtures/arrivals-30fps.json`). With stamped
  frames the RTP timestamps are exact (41.7 ms apart). Page timers of hidden tabs (setInterval, setTimeout,
  `scheduler.postTask`, `AbortSignal.timeout`) fire once a second unless the tab is audible; focus emulation hides
  that, so measure it under xvfb (see above). Frames are picked up on the source page's main thread, so any
  long task there skips frames in the mirror (a `longtask` `PerformanceObserver` in the MAIN world shows them; a
  DevTools trace of the tab names the script). Ours count too: the caption search (`findCaptions`, every 2 s while a
  player shows none, as on YouTube with captions off) once took 60 ms in Chrome and 120 to 220 ms in Edge, from
  `chrome.dom.openOrClosedShadowRoot` (2 to 5 µs a call, more when it throws) asked again for each element on each
  level: `Shadows` asks each element once per search.

## Blind Wave
- blindwave.com has two players: Streamable frames for full lengths (`preload="none" loop`, a plain MP4, 1080p to 360p,
  volume 0.51 and not muted on every load) and YouTube embeds for reactions. The embeds ask test profiles to sign in
  ("confirm you're not a bot"): not tested there. The first episodes of seasons are free.
- The site changes pages without loading them (Swup): the frame is replaced, the tab stays.
- What broke there showed only in tabs that were really hidden, and with two videos and nobody touching the player: a
  single video that is gone, a click and a moved pointer all show the controls, which bring the picture back.
- Firefox starts no media in a tab that was never shown: activate tabs opened by a script once. Its pictures may be a copy
  (a `<video>` in the tile), so don't look for canvases only.

## Pictures on the screen
- To distinguish a skipped picture from a still scene, encode the frame number as black and white bars and read
  their centres from the screen. On the 165 Hz display with a hidden, muted 3840 × 2160 H.264 source at 60 fps
  and a 2560 × 1440 player, screen sampling missed 1 number in 18 s on Chrome and 3–19 in 20 s on Firefox.
  The worker can draw pictures that screen sampling misses. Check for an overlapping window even if the browser
  reports focus. With both real Firefox tabs hidden, moving areas of both pictures measured 24 changes/s.
- Frame pacing: in the player page, watch `framesShown` of each canvas from a `requestAnimationFrame` loop and count
  refreshes between changes (a 24 fps video at 165 Hz should show 6s and 7s, rAF should tick every 6.06 ms). Timings
  of the received frames: `getStats()` inbound `jitterBufferDelay`, `totalDecodeTime`; `VideoFrame.metadata()` has
  only `rtpTimestamp`. It is the sender's capture time on the wall clock (90 kHz): even within 1 to 2 ms where
  arrivals spread over 30 ms, unchanged by seeks and playback rates, and running on through pauses (a paused hidden
  video keeps sending frames). To tune `FrameSchedule`, log `[performance.now(), rtpTimestamp]` per frame in
  `picture.ts` and replay it in a unit test (`tests/fixtures/arrivals-capture.json` is such a recording).

## Firefox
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

## WebRTC
- Inbound WebRTC stats: wrap `RTCPeerConnection` in an init script of the player page to collect its connections,
  then `getStats()` on them. A negotiated H.265 means hardware encoding (Chrome has no software H.265 WebRTC
  encoder); `mediaCapabilities` `powerEfficient` is unreliable for this.
- Encoder rate control budgets frames from `maxBitrate`: with too little headroom, hardware encoders follow each cut
  with about a second of starved frames (QP up to 40, near-zero bitrate). Outbound `qpSum`/`bytesSent` sampled every
  200 ms shows it.
- Not reachable through DevTools: `chrome://` pages (`chrome://gpu`) and content scripts' isolated world, so outbound
  encoder stats need logging from `src/content/mirror/rtc-sender.ts`.
