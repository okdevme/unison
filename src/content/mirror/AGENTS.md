# Sending pictures to the player

`src/player/pictures/mirror.ts` opens `MIRROR_PORT` straight to the bound frame, `src/content/mirror/source.ts` answers
with size and subtitles (`src/content/page/subtitles.ts`) and the picture: as frames packed on the GPU (`RawSender`,
Firefox and Chrome, `docs/agents/frames.md`) where it can, otherwise as a WebRTC offer (`RtcSender`,
`docs/agents/webrtc.md`). The background is not involved in mirroring.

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
