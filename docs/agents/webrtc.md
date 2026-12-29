# WebRTC fallback

The track of `RtcSender` comes from `src/content/mirror/poll-frames.ts`: it polls `new VideoFrame(video)` every 4 ms
(`src/content/ticks.ts`: a blob worker's timer, as Chrome throttles a hidden silent page's own timers to one wake-up a
second, which mirrored at 1 fps until the tab was heard; where the page's CSP blocks the worker, even for content
scripts (YouTube), the page's timer plus ticks from the background over `TICKS_PORT`. Not from the player: drawing
pictures delayed its timer by 16 ms or more several times a second, which skipped frames at 60 fps) and writes each
frame once to a `MediaStreamTrackGenerator`, stamped by `FrameStamps` (`src/core/timing/stamps.ts`) from its media time
on the wall clock, and repeats it every 250 ms while paused, as copies drawn into a canvas (on some machines Chrome
passes a frame of the same decoded picture to the sender only once: a paused picture lost while the connection came up,
or its encoding was off, never came).

Don't go back to `captureStream()` (now only the fallback: Firefox, failed reads): it samples the element on a timer of
its own (30 fps, or the rate it saw at start), which repeated every 4th frame of a 24 fps film and repeated or skipped
others near the film's rate.

## Encoding
Each `VideoTile` reports its device-pixel size (`Mirror.show`), the sink sends the largest as a `view`, and the source
sizes, prices and pauses its encoding with `encodingFor` (`src/core/pictures/encoding.ts`). Codecs are ranked
hardware-first via `mediaCapabilities.encodingInfo({ type: 'webrtc' })`.

Keep encoder reconfigurations rare (settled views, shrink only by half, even sizes): on Windows, odd H.264 sizes fall
back to software, and recreating hardware encoders often can kill the page's own decoder (`PIPELINE_ERROR_DECODE`, keyed
mutex).

## In the player
The player draws pictures into canvases (`src/player/pictures/picture.ts`: `MediaStreamTrackProcessor` → `FrameSchedule`
in `src/core/timing/pacing.ts` → `drawImage` in the first `requestAnimationFrame` from when a frame is due), with
`<video>` only as a fallback (Firefox's `mozCaptureStream`). The processor's frames and the canvas
(`transferControlToOffscreen`) go to a worker of their own (`src/player/pictures/worker/track-worker.ts`), whose
animation frames come on time whatever the player's page does: painted by the page, 20 ms of other work every 100 ms put
31 % of the frames of a 24 fps film off its 6/7-refresh cadence, in the worker none, at the same CPU. `FrameSchedule`
paces by the frames' RTP timestamps (`VideoFrame.metadata()`), not their arrivals, and holds them back by a lag covering
the arrivals' spread (about 25 ms).

Don't show pictures with `<video>` or a `MediaStreamTrackGenerator` in the player: with two or more WebRTC video sinks
on screen, Chrome's viz `FrameRateDecider` halves the display rate (165 → 82.5 Hz), and a video shows frames unevenly as
they arrive.

## Known limitations
- Over WebRTC, pictures show slightly later than the tabs' sound: about 10 ms to encode, 17 to 30 ms in WebRTC's jitter buffer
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
