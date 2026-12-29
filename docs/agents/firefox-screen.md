# Late pages in Firefox

In Firefox, pages miss their turn on the screen, mostly as reading a video changes how Firefox shows it (copies of videos
are never read, `firefox-copies.md`). What makes that happen less often:

- What holds pages up is Firefox's decoder. It works on the same D3D11 device, so in the same queue of commands, as
  the compositor (`ReuseDecoderDevice`). Plain pages show the decoded textures themselves (zero copy), but the first
  time WebGL reads a video, `GpuProcessD3D11TextureMap::GetSharedHandle` turns that off for good, and from then on
  each decoded picture is copied (`CopyDecodedVideo`), whether it is decoded yet or not: the copy waits for the
  decoder on the GPU, and a page put together right after it waits behind it. No extension can switch that off
  (see "What it takes" below), and all other ways to read a video (`VideoFrame`, `createImageBitmap`) go through the CPU
  (Firefox 162; with H.264 every fourth picture is copied before it is decoded, with VP9 all are). So the player can
  only choose the moment, at the rates that leave a choice: `Beats.place` moves the leading picture's beat to where
  pages come most evenly, for all videos together, by when each picture came up in its tab (`RawFrame.up`, about 2 ms
  after the copy). What counts is when the page is put together: Firefox does that at the tick after the one its canvas
  was drawn at. `WAITS` tells how many pages come late by how long after a picture came up that is, measured with two
  videos of 4K 60 fps, one in full screen with the other inset, on the primary screen (each page matched to its
  refresh): right at the hand-over of the next one 60 % at 165 Hz, 50 % at 144 and 4 % at 120, none at 60 and 75 Hz
  (`ROOMY`: the moment doesn't matter there), in the 5 ms after it up to 8 %. Measured again with VP9, it was the same
  within 0.5 ms. The exact ticks count: at 120 Hz there are only two moments to choose from. Two tabs come up 6 to 8 ms
  apart in nearly all runs (probably as Firefox starts sound in steps of 10 ms), so hardly any moment is free of both.
  Moving the second video by those 7 ms once didn't help: 10 runs were no better on average, and the one in which both
  came up together lost 29 pictures, probably as the decoder has both to do at once then. A video that plays alone has a
  table of its own (`WAITS_ALONE`): the GPU runs at half its clock then (P3, 900 MHz instead of 1700). Pages put
  together 10 to 13 ms after a picture came up lost 1 % of them at 144 and 165 Hz, always a few before a keyframe (10 to
  50 times the bytes, so decoding it takes long), those 3 to 9 ms after it 0.05 %. What is left of it are pictures with
  many bytes, which hold up all pages for up to 36 ms. The player drew all of the lost ones in time. At 60 Hz there is
  one moment per picture, which goes through all of them every 20 s (59.95 Hz). A single H.264 video of 4K lost 40 to 50
  % of the pages put together in the 6 ms after a copy right behind a keyframe, and 0.04 % of the 16,000 others: 2
  pictures in 20 s, with VP9 1, on top of the slips.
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
  165 Hz 2.0 to 3.1 ms instead of 8.9, plain 2.4 to 2.8). Plain pages take 3 to 5 % of the GPU then instead of 2 to 3,
  as they copy pictures as well. An extension can't get there: `DeviceManagerDx::CreateDecoderDevice` gives the
  compositor's device to all decoders asked for with hardware WebRender on, and others don't decode in hardware.
  Firefox's blocklist has the setting off for Intel's Gen12 graphics (and newer ones, by driver) already, so the player
  should do as well there (not measured). On AMD Firefox ignores it (all versions since 115), as separate devices
  crashed the drivers.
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

## Known limitations
- In Firefox on Windows, videos of 4K 60 fps in AV1 or VP9 that the player can't copy lose pictures (7 % of two in AV1,
  4 % of one, 0.6 % with VP9): reading a video has Firefox copy each decoded picture in the queue its pages wait in,
  too. That concerns tabs opened before the extension was installed, videos read before (once a copy failed), and the
  page player. With `gfx.direct3d11.reuse-decoder-device` off in `about:config` (and a restart) they lose no more than
  plain pages. Firefox ignores that on AMD graphics, and an extension can't set it.
