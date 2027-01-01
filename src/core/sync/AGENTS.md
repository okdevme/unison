# Sync engine

- `src/core/sync/engine.ts` (`SyncEngine`) is pure: time and side effects come only through its `io`
  (`now`/`apply`/`changed`). Unit tests drive it by mutating the module-level `now` in
  `tests/unit/core/sync/engine.test.ts`. Engine changes need unit tests.

How it keeps videos together:

- User actions on any video move the timeline; everyone else is aligned to it.
- The main video drives the timeline clock; the others are drift-corrected by nudging `playbackRate` (±5 %), or by
  seeking when off by more than 1 s (0.25 s for players that reset the rate).
  Tabs report their time through `PlaybackClock` (`src/core/timing/playback-clock.ts`): Firefox moves `currentTime` on
  only every 40 ms, as much as the drift that starts a correction, so videos 33 ms apart were sped up and slowed down
  by up to 4 % now and then (heard, and pictures uneven for seconds). The furthest of the latest readings is within 3
  ms.
- A video waiting for data for more than 400 ms, or playing an ad, triggers a barrier: all pause at the same
  timeline position and resume together once every video is ready.
- A play or pause its page or browser made because of its tab (`UserEvent.byTab`) moves nobody: that video is aligned
  again, at once: 1.5 s later it would have to seek, and many pages (and Chrome) pause a hidden video for that, so it
  never got out of it. One refusing even this is asked again at the pace of its reports (`SYNC.resendMs`). Alone, a video
  does as it likes.
- Videos outside their range (before their start, after their end) are held paused and start automatically. Once
  every video has finished, the timeline stops, and "Play all again" starts over from the earliest start.
- Disconnected videos are retried until their tab is closed or they are removed; the others keep playing. With none left
  that can play (all disconnected or blocked), the timeline stands still (`checkStranded`).
- A main video that joins the others again tells its old position first, by a report and by `started`: neither moves the
  timeline while it is on its way (`underway`). It took everyone back by as long as it was gone.
- Start times are remembered per main video / synced video pair; clearing one forgets it.
