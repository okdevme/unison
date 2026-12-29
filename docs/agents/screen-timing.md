# When pictures reach the screen

## Scope and measurements
**Scope: one monitor.** The player is built for and measured on the primary (or only) screen for now, at the common
rates of 60, 75, 120, 144 and 165 Hz. What a slower second screen on Windows needs (a limit on how often the page
changes, fades in steps, Firefox's "Smoother pictures" option) and what was found out about it is on the branch
`feat/secondary-monitor`, in its last commit. Don't add such logic here.
Measured there Dec 2026 (4K 60 fps with sound, tabs hidden, player in full screen, 2 to 3 runs of 20 s each; jitter: how
far the moments pictures reach the screen are from an even 60 a second, in ms, plain pages with the same videos in
brackets):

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
isn't on par there, least of all with 4K AV1 (7 % lost, `firefox-screen.md`).
Other jitter and losses given here and in `firefox-screen.md` were measured in full screen on a second screen of 75 Hz
next to a primary one of 165 Hz, unless they name a rate: take them for comparisons between builds only.

## Drawn together
**All pictures of the player are drawn together.** Each change of the page has the browser put it together once more, on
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
  Details in the next section.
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

## The stage
The stage: tiles describe their picture (`useStaged` in `VideoTile.vue`: id, opacity, corners), `useStage` in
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

## When tabs read pictures
**When a tab reads a picture decides when the player's page gets to the screen.** Reading it frees its texture, and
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

## After hold-ups
After the computer was busy for a moment (all cores for 20 ms are enough), Chrome brings up the pictures of a hidden
video 8 to 12 ms earlier or later than before, for good, although the video's clock and the stamps go on evenly.
Following that, the player moved all pictures at once, and videos turned, losing a picture (3 times in 50 runs of 40 s;
with such moments provoked every 2 s, 6 times in 2 runs, now 0 in 3). So times count from the stamps: tabs tell when
they sent a picture (`BitmapFrame.age`) and when pictures typically come up (`late`, `FrameStamps.lateness`), and hold
them back from the stamp on. The leading video stays on its beat as long as its pictures come in time
(`EARLIEST_HELD`, `LATEST_HELD`), and goes back to the best moment by 0.02 ms a picture (`GLIDE`). It also glides away
from where another video turns (`TURN_MARGIN`): one that started 1 ms from there stayed for 20 s, then turned after all
(2 of 28 runs).

## Hidden videos
Chrome moves a hidden video on when it is looked at (`new VideoFrame(video)`), and picks the picture for as long ahead
as the last look was ago (`VideoFrameCompositor::UpdateCurrentFrameIfStale`): after a stall of the page by 12 to 20 ms,
pictures were skipped for good. So `RawSender` looks at every tick, also while the player owes it acknowledgements,
and holds the pictures back until there is room (`MAX_HELD`). It also asks for `requestVideoFrameCallback` twice a
second (`keepMoving`, above 30 fps): the callback never comes in a hidden page, but Chrome moves the video on by the
screen's refreshes for a second each time, off the page's main thread. Lost with two 4K 60 fps videos, 6 runs of 40 s
each in turns: 1 of 28,788 pictures with it, 4 of 28,796 without, for 7 % of a core.

## Chrome's priorities
Those stalls come from Chrome's priorities: it runs the process of a hidden tab at idle priority unless the tab is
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

## Tried and left
Tried and left: a `desynchronized` canvas (old pictures flickered up in between), and a worker per picture
agreeing over a `BroadcastChannel` (their clocks differ by up to 0.1 ms: some were drawn apart each second).
