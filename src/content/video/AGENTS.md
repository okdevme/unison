# Videos in their pages

## User actions and commands
`src/content/video/controller.ts` tells user actions apart from its own commands. A user seek emits on `seeking`,
not `seeked`: switching back caused seeks into unbuffered ranges to be reverted.
Players with a play state of their own (Prime Video) pause the element during seeks and undo plays/pauses made
while busy: after a seek or a command, the controller "settles" (`Settling`): it reports the intended state, swallows
the player's own plays/pauses (toward the intended state; against it while seeking/loading, or right after a seek
the player made itself), re-applies a command the player undid, and kicks seeks stuck while paused with a cut-short
`play()`+`pause()`. Only presses (`pointerdown`/`keydown`/`touchstart` outside `<unison-player>`) mark user intent.
Don't swallow plays/pauses on timing alone: tests and media keys pause programmatically right after commands. The
one exception, `COMMAND_ECHO_MS` (an undo within 150 ms of a command), applies only once the player was seen acting
on its own (`selfWilled`); e2e tests acting right after a command should wait a moment.
Adapter players move the content before their element (Netflix pauses, then seeks): `pageSeeked` reports such
jumps as user seeks (on events, reports and polls); while a seek of Unison's is pending it ignores jumps back to
where the video was (Disney's clock lags). Commands pause before they seek (Hulu resumes seeks made while playing).

## The end of a video
Videos ending before the timeline does never reach their end (streaming players close or go on to the next episode
then): the engine sends them `holdAt` (`SyncEngine.holdPoint`, `SYNC.holdMargin` before the end; null for the
videos the timeline ends with) with commands, and again from `tick` when the timeline's end moves. The controller
pauses itself there (`HoldPoint`: timer, plus each `timeupdate`) as a command of its own. From the hold point on, the
engine treats the video as past its range (status "Finished").
Embedded players loop their videos (Streamable): `loop` is off while a video is bound, or its start would take everyone
along.

## Restoring a video
When restoring a streaming video with automatic preload, wait for the first frame before seeking
(`loadingFirstFrame`, `loadeddata`). On Firefox, YouTube could keep fetching only its own resume position
after an earlier seek and never load Unison's position. Manual adds and metadata-only preloads don't wait.

Embedded players leave loading to the first play (`preload="none"`, `Candidate.unloaded`), so after a reload nothing tells
which video it is: `Bindings.askToLoad` has them loaded (`src/content/video/reload.ts`), the likeliest first, one at a
time. Chrome puts off loading in hidden tabs whose frame never played anything, for good: `allowHiddenLoads` plays a muted
stream there first. `load()` ignores `preload="none"`, setting `src` doesn't.

A frame's videos are known for as long as its port (`VIDEOS_PORT`) is open: frames that hang, crash or are discarded say no
goodbye, and their videos stayed listed as ghosts. Don't close it because a scan finds nothing: the bound video is out
of its sight in the page player (closed shadow root).

Pages start over with their own volume: the hub keeps it (`ParticipantRecord.sound`) and gives it back before the video is
told to play, as a muted one may without a click. Refused (`blocked`), a video ends its settling at once: the click that
plays it is then the user's, and it joins the others. That click counts in the page when made in the player in Chrome
(`unblock`), in Firefox only in the tab itself, which is shown then.

## Ads, subtitles and next episodes
Ads: `src/content/video/interruptions.ts` (page adapters, YouTube's `ad-showing`, visible ad labels/countdowns from
`src/core/page/ad-labels.ts`, shorter duration; not for adapters that tell the content). Labels count only if seen
with ancestors' opacity (Paramount+ fades its badge's container and keeps it) and while some video in the player plays
(pause ads); not at all for adapters that tell the content (`tellsContent`). Captions in the page
(`src/content/page/subtitles.ts`) need a caption word of their own in a name (`src/core/page/caption-names.ts`; titles
are named "subTitle"/"subtitle" too) and no episode label; their text leaves out transparent copies and style sheets
(`visibleText`). Native cue rendering of a moved video is hidden in the page player (`NATIVE_CUES`); CDP doesn't
report `::cue` matches, so it is checked by eye. Next episode: URL change (hub) or a reload of the element with another
duration that isn't an ad (`ControllerHost.changed`, the agent rescans before `unbound` so the hub doesn't rebind
the old candidate).

## Known limitations
- A play or pause in a page with nothing pressed, right after a command of Unison's (within `COMMAND_ECHO_MS`), is
  taken for the player undoing the command once the player was seen acting on its own (Prime Video): such a media
  key press is then undone.
- A Netflix ad break reached while its tab was in the background was seen waiting until the tab was shown; the others
  wait with it (for 3 minutes at most).
- Volume sliders set the `<video>` element directly: players that keep their own volume (YouTube) show the old level
  in their own slider. Unmuting a video that started muted may pause it under the autoplay policy ("Needs a click").
