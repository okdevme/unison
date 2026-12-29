# Pictures sent as frames

## Packed frames (Firefox)
Where it can't play a copy (`firefox-copies.md`), Firefox (no `MediaStreamTrackGenerator`/`MediaStreamTrackProcessor`)
sends no WebRTC and runs no video encoder: `RawSender` (`src/content/mirror/raw-sender.ts`) sends each frame once, at
the size shown, in a `RawFormat` (`src/core/pictures/encoding.ts`, BT.709 limited, laid out by `rawLayout`) the player
named in `start` (`rawFormats()` in `src/player/pictures/picture.ts`): `rgtc` (luma in BC4 blocks, chroma in BC5, 0.75
bytes a pixel) where the player's WebGL 2 has `EXT_texture_compression_rgtc`, else `i420` (1.5 bytes). Each tick it
checks `totalVideoFrames` (a hidden tab's own timers are throttled: same `ticks()` as Chrome) and takes a frame when it
moved. `FrameGrabber` (`src/content/mirror/grabber.ts`) uploads the video to WebGL 2 (a GPU copy, also of 4K frames),
scales it with a box filter (each pixel the mean of the source pixels it covers, as libyuv scales for WebRTC; mipmaps
were visibly softer), packs it into the format in a fragment shader (a pixel of a 1024-wide RGBA texture per 4 bytes of
the frame; for `rgtc` each block takes its lowest and highest sample as its ends and each sample the nearest of the 8
levels) and reads it back through a PBO without waiting for the GPU. The player uploads the blocks as they are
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
browsers): told of each picture, two videos of 60 fps took 4 % more of a core, in threads woken up for nothing else.
That and moving the frames' bytes to the relay (next section) took Firefox from 128 to 116 % of a core at 60 Hz and from
144 to 129 at 165. Why not encode: release Firefox gives extensions no hardware encoder (WebCodecs encodes in the tab's
process, where only software encoders are allowed; the GPU-process WMF encoder is Nightly only,
`media.use-remote-encoder.video. platform`). VP8 ran at libvpx's slowest speed, one thread per encoder, 4 encoder
threads per process (`MediaPEncoder`): striped encoding still took 55 % of a 12-thread CPU for two videos in full screen
and shrank them. Windows' software H.264 holds 12 frames (500 ms) unless flushed per frame (Firefox sets no
`MF_LOW_LATENCY`), and still took nearly as much. Measured Dec 2026 (GTX 980, YouTube 1440p and kino 4K at 24 fps,
player full screen: 2560 × 1440 plus 1494 × 784): playback alone 3 %, with the player `rgtc` 8.3 % (I420 13.3 %);
latency from grab to arrival 19/12 ms (I420 32/17), shown 41 to 48 ms after the tab showed it, 6 and 7 refreshes a frame
at 165 Hz. Where the CPU goes (profile, % of a core, `rgtc`): GPU process `CanvasRenderer` (all WebGL of tabs and
player: readback, uploads) 19, parent `IPDL Background` (every `MessagePort` message goes through the parent, also
between frames of one process) 12, the player's workers 17 (deserializing, uploading), our part of the tabs' main
threads 3 to 5. Hardware encoders: none in WebCodecs or WebRTC (`encodingInfo` `powerEfficient` false for all codecs).

## The relay
Frames don't go over the extension port: Firefox keeps every port message in a `StructuredCloneHolder` in the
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

## Chrome
Chrome sends frames too (packed, or as bitmaps, see the next section) wherever the player shows `rgtc`, both pages are
secure contexts and the relay reaches the player (`MirrorSource.sendsFrames`). Measured Dec 2026 (GTX 980, YouTube 1440p
and kino 1080p, player full screen): frames 7.7 to 8.8 % of a 12-thread CPU all told, hardware H.265 9.2 to 12.2 %
(WebRTC's loopback network alone 1.5 to 2 %), software VP9 34 to 41 % (each source tab 16 to 17 %), playback alone 3.4
%. Frames also show at the tile's exact size (WebRTC sends quarter-octave steps the player scales again), skip WebRTC's
20 to 25 ms jitter buffer and create no hardware encoders, which have killed pages' decoders. Chrome's extension ports
carry JSON only: frames wait for the relay, and if it doesn't get them through (taken out of the page, no
acknowledgement) the tab offers WebRTC after all (everything in `webrtc.md` about encoders, `encodingFor` and the
received track holds for that fallback); the player drops the frames' picture for the track then, and the WebRTC
connection for frames the other way round. Chrome passes `window.postMessage` between processes through the browser's (2
% of the CPU for two pictures, plus a copy in the relay): there the content script sends the relay a port of its own
once (`FrameRelay` `direct`), which the relay's worker hands on to the player's picture (`{ source }`, `RelayOutput`),
and the frames go straight from the tab to the player's worker. Firefox's ports go through its parent process and copy
in the sending thread, so it keeps the relay's worker posting. `relay.html` is web-accessible in Chrome with
`use_dynamic_url` (an id per session, so that pages can't find the extension): `getURL` gives that URL, but the document
has the extension's own origin, which `postMessage` must name.

## Bitmaps (Chrome with a GPU)
With a GPU, Chrome's frames aren't read back at all (`BitmapFrame`): `FrameGrabber.bitmap` scales the picture as above
into its canvas and takes it with `transferToImageBitmap()`, and posting that bitmap to the player's worker passes only
a handle of its texture between the processes. A `bitmaprenderer` canvas shows it (`BitmapScreen`),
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

## Looking for new pictures
`RawSender`'s clock (`ticks`, at a `Pace`, `src/core/timing/pace.ts`) looks for a new picture every 8 ms up to 30 fps
and every 4 ms above. While the video is paused or its picture isn't shown it rests for 200 ms at a time, and events
and views wake it: that is what paused videos save, also in Firefox (18 → 8 % of a core).

Chrome's `RawSender` polls `VideoFrame(video).timestamp` during playback and uses `FrameStamps`. On a hidden
muted video, polling only `totalVideoFrames` let the counter jump in bursts about 250 ms apart. Firefox keeps
the counter path as reading `VideoFrame` copies the pixels there. Measured Dec 2026 on this machine with a
hidden 3840 × 2160 60 fps H.264 testsrc2 clip and a full-screen 2560 × 1440 player: Chrome went from 6.1 to
59.5 screen changes/s (8.1% CPU after), Firefox 54.3 to 59.0 across runs (13.2% CPU). Screen samples hashed
a 24 px wide stripe across the moving line, CPU samples ran separately for 10 s. These measure 1440p output.

## Stamps and uploads
Chrome uploads the very `VideoFrame` it stamped. Uploading the element afterwards sometimes picked up the next
picture, repeating one and skipping another. `FrameStamps('raw')` lets an early picture keep its media time.
A burst at the start leaves the stamps up to 150 ms ahead for good, which is fine, as only the usual lateness counts.
Limited to 150 ms from the wall clock itself, though, they started over once the clocks had drifted apart enough (70 ms
an hour): nine pictures with the same stamp, and 4 s of pictures up to 12 ms off, or a video a picture later for good.
`FrameSchedule('raw')` targets 22 ms after the median arrival relative to the capture grid, correcting at most
1 ms per picture. A single slow upload used to move subsequent draws onto other uploads for several seconds.
Bitmaps are drawn 32 ms after they came up at best (60 fps; a film's 23.5); the tab holds them back for most of it
(`screen-timing.md`).
Keep WebRTC's separate timing. On Firefox, forcing GPU completion, flushing every upload or drawing immediately
didn't reliably improve the screen cadence.

## Known limitations
- Pictures Firefox sends take 0.75 bytes per pixel shown per frame (`rgtc`), or 1.5 where the player can't show those
  (`i420`). Larger or faster ones than the byte budget allows are sent smaller: with `rgtc`, 4K fits at 24 fps and 1440p at
  60, but not 4K at 60; with `i420`, 1440p fits at 24 fps, but not 4K.
- Without WebGL 2, Firefox falls back to `mozCaptureStream`, which silences the element, so the content script plays the
  captured sound back in the tab.
