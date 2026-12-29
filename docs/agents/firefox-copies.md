# Copies of videos (Firefox)

Where it can, the player shows a video of 1440p or more by playing it once more, muted and
in step with the tab's (`CopyPicture`, `src/player/pictures/copy-picture.ts`), instead of having its pictures sent.
Firefox shows that like any other video, and stops decoding the tab's after 10 s in the background
(`media.suspend-background-video`): what `firefox-screen.md` says about its decoder doesn't apply then.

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
- Measured Dec 2026 as the table in `screen-timing.md`, in Firefox's own settings (two videos of 4K 60 fps with sound, 3
  runs of 18 s for each rate and codec, AV1 and VP9 with hidden pictures through Media Source Extensions, H.264 as
  files), plain pages in brackets: lost 117 of 95,000 (102 of 97,000), AV1 96 (78), VP9 13 (17), H.264 8 (7). Jitter at
  60, 75, 120, 144 and 165 Hz: 0.8, 3.8, 0.8, 2.2 and 2.0 ms (0.9, 3.8, 0.6, 2.3 and 2.3). 0.5 of a core (0.33), 1.8 %
  of the GPU (2.2), 950 MB (510). One inset in the other: 2 of 6,500 (3). One AV1 video: 1 of 5,400 (46). Sending the
  pictures of AV1 and VP9 instead took 1.3 to 1.8 cores, 17 to 21 % of the GPU and 860 MB, and lost up to 7 %.
  One more run at 75 Hz lost 137 pictures of one video only, which got to the screen apart from the rest of the page
  (two changes within a refresh). Plain pages do that as well now and then (2 of 77 runs at 75 Hz, none at other rates),
  probably as Windows shows that video on a plane of its own. 6 more runs didn't show it again.
  The Firefox columns of that table are of pictures sent, as for videos that can't be copied.
- Not copied: protected videos, those fed from a worker or in `sequence` mode, tabs opened before the extension was
  installed, files in private windows, and all in the page player, which can't reach the hub the port comes through.

## Known limitations
- Firefox keeps up to 128 MB of what a page appended to a video of 1440p or more, and 8 MB of others, whether it is in
  Unison or not, and the player buffers it once more. Files of 1440p and more are loaded twice while the player shows
  them.
