# Sending pictures to the player

`src/player/pictures/mirror.ts` opens `MIRROR_PORT` straight to the bound frame, `src/content/mirror/source.ts` answers
with size and subtitles (`src/content/page/subtitles.ts`) and the picture: as frames packed on the GPU (`RawSender`,
Firefox and Chrome, `docs/agents/frames.md`) where it can, otherwise as a WebRTC offer (`RtcSender`,
`docs/agents/webrtc.md`). The background is not involved in mirroring.

## Rules
The reasons and measurements are in the files named; read them before you change the part concerned.

- Never read a picture of a video whose copy the player shows: Firefox then decodes it for good, also in a hidden tab, so
  everything is decoded twice (`docs/agents/firefox-copies.md`).
- In Firefox, read videos with `texImage2D(video)` only: `new VideoFrame(video)`, `copyTo` and `createImageBitmap(video)`
  go through the CPU. In Chrome, upload the very `VideoFrame` that was stamped, not the element: that may have moved on
  (`docs/agents/frames.md`).
- In Chrome, when a picture is read, and when its `VideoFrame` is closed, decides whether the player's next page is late.
  So the player calls for pictures (`RawSender.next`), the tab holds them back as long as the player asks, and it keeps
  the latest 4 (`KEPT`) ("When tabs read pictures" in `docs/agents/screen-timing.md`).
- Chrome moves a hidden video on only when it is looked at: look at every tick, also while no picture may be sent ("Hidden
  videos" in the same file).
- Take time from `ticks()` (`src/content/ticks.ts`): the page's own timers fire once a second in hidden silent tabs, and
  the player's are held up by its drawing (`docs/agents/webrtc.md`). Keep other work on the page's main thread short: long
  tasks skip pictures (`docs/agents/debugging.md`).
- Frames go through the relay, moved instead of copied. Over the extension port, Firefox keeps each one in memory until a
  garbage collection. Never post a bitmap to a port still on its way to another process: Chrome's main thread hung for
  good. Wait for the `hello` (`docs/agents/frames.md`).
- WebRTC is the fallback only. `captureStream()` is the fallback's own fallback: it repeats and skips pictures. Create and
  reconfigure encoders rarely, with even sizes: it can kill the page's decoder (`docs/agents/webrtc.md`).
- Hidden tabs don't play a tone to raise their priority. That worked, and was removed on purpose ("Chrome's priorities" in
  `docs/agents/screen-timing.md`).

## Videos from other origins
Videos loaded from another origin without CORS (Streamable's CDN, in the iframe Blind Wave embeds) can't be read
(`SecurityError`, the `cross-origin` notice): `src/content/video/cors.ts` probes the server with a CORS `fetch`
(`credentials: 'omit'`) and, if it allows it, loads the element again as `crossorigin="anonymous"` through
`VideoController.reload`, which treats the reload as Unison's own (no user event, no next episode, commands meanwhile
applied once loaded) and puts back time, play state, rate and `preload`; once per element and URL, back as it was if the
load fails.

- Cross-origin videos whose server allows CORS are loaded again when the player first shows them: a short buffering,
  which holds the others for a moment. Should the page load a video from a server without CORS into that element
  later, its first load fails and the element is loaded again as the page asked. Servers that need cookies for CORS
  aren't handled (the element stays cross-origin, "Watch in tab").

## Hidden tabs
Hidden tabs get no `requestAnimationFrame`, which froze page-drawn subtitles (YouTube when muted, Vidstack players):
while a mirror is open, the MAIN-world content script `src/content/page-world/animation.ts` runs a hidden page's frame
callbacks from a timer and on `timeupdate`.

- A hidden player (`document.hidden`) reports empty views (`useMirrors` in `src/player/pictures/mirror.ts`): tabs stop
  sending (Chrome: encoding) once the shrink delay passed, and start again at once when it shows.
- Chrome stops decoding videos whose tab stayed in the background for a while before the player showed them. The
  player detects the still picture and offers "Show picture", which flashes the tab once.
