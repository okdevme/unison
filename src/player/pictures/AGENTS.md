# Showing pictures

## How it works
- The player shows the frames with `RawPicture` (`src/player/pictures/picture.ts`) and its worker (`raw-worker.ts`),
  which gets the relay's port itself: each frame is uploaded to WebGL textures before it is due (one set of planes per
  frame waiting, so showing one is only a draw), converted on the GPU and paced by the shared `Painter`
  (`src/player/pictures/worker/painter.ts`) in the worker's own animation frames. Nothing is read back. All pictures of
  a page share the worker (`showInWorker`).
- Tiles are placed on whole device pixels with even sides (`box` in `LayoutCanvas.vue` and `VideoTile.vue`), and the
  view a tile reports is that size: a picture sent at that size shows pixel for pixel. Placed between pixels or a
  pixel off, the browser scales it once more, which blurs it in wide bands.

## Rules
The reasons and measurements are in `docs/agents/screen-timing.md` unless another file is named; read them before you change
the part concerned.

- While videos play, nothing else in the player may change more than needed: each change has the browser put the page
  together once more, on the thread that also decodes videos. No animations, and no steps finer than the playhead's (4 a
  second). An e2e test checks that a player left alone doesn't change. The one exception is the pulse in Firefox
  (`docs/agents/firefox-screen.md`).
- One worker draws all pictures of the player, in one task right after the animation frame (`afterwards` in
  `raw-worker.ts`): not in the animation frame itself, not in a task each, and not in a worker each.
- Don't show received tracks with `<video>` or a `MediaStreamTrackGenerator`: two or more halve Chrome's display rate
  (`docs/agents/webrtc.md`).
- Two or more pictures go on the stage, one canvas for all. Send it an arrangement only when that differs (`unchanging`).
  Draw no corners with `clip()` and no pattern fills there: they cost GPU time and memory.
- Close every frame and bitmap once it is done with, also those that can't be drawn: the garbage collection of 200 MB a
  second stops the worker, and textures that aren't given back run out (`docs/agents/firefox-screen.md`).
- The numbers in `beat.ts`, `pacing.ts`, `stamps.ts`, `painter.ts` and `steady-frames.ts` are measured, and moving a
  picture's moment for good loses one. Change them only with measurements from before and after, on a real screen at 60,
  75, 120, 144 and 165 Hz (`docs/agents/debugging.md`).
- The player is built for one monitor: add no logic for a slower second one.
- After changes to how pictures are shown, run the e2e tests with `BITMAPS=0` and with `BITMAPS=1`
  (`tests/e2e/AGENTS.md`). They have no GPU, so they say nothing about timing.
- `mirror.ts` and `picture.ts` have stand-ins in `promo/mocks/`: keep their exports in step (`promo/AGENTS.md`).
- In a page, each picture is shown in a frame with a worker of its own instead (`src/page-player/AGENTS.md`).
