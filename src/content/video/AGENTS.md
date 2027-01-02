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

## What a page does on its own
- **Hidden tabs** (`hidden-tab.ts`): videos play on while their tab is hidden. Chrome pauses those that never had sound since
  they were loaded (muted from the start, usual after an autoplay), and again every 6 to 10 s. Setting volume 1e-6,
  unmuting and putting both back within one task makes it count as heard, for good; without a click in the page, Chrome
  pauses the video instead, so those are only played again. Some pages pause their video themselves (Yahoo every 2 s
  while muted, The Independent 60 ms after each play, until the third). Such a pause is sent as `UserEvent.byTab`, and the
  engine plays only that video again, where it is: a seek in a hidden tab makes Chrome pause it once more. Pauses at
  other times count as the user's (media keys, picture-in-picture), as do those of a page that refuses 5 times in a row,
  each time at once (60 to 200 ms). Timers of hidden tabs run once a second, so watchers pause about 1000 ms after each
  play: counting those too paused everyone now and then. Media keys don't reach muted videos: once a page pauses one
  within 3.5 s of its tab being left, it is the page that does so until the tab is shown (Yahoo, every 1 to 4 s).
- **Starting up** (`start-up.ts`): players put a video they load where it was left the last time, and some play it
  (VK, Yahoo; BitChute three times in 4 s). For videos bound before they loaded anything, and for 10 s in pages nobody
  touched (`userActivation`, new after a reload), that isn't the user's: Unison puts it right afterwards. Until then
  the reports are `strayed`: the main video's position drives the timeline, and would take everyone along. Not every
  jump comes with a `seeking` (VK's video is at the start once it was paused during its first seek), and a video
  played for a moment isn't where it was either (Yahoo, 0.6 s). It is put back once the player is done, also if the 10 s
  are over by then (hidden tabs check late: Rutube had played for 3.5 s).
- **Before Unison's first command** the page may do so as well (BitChute, 5 ms after it was bound): only the engine knows
  that the video is about to be sent elsewhere, so these events are marked `UserEvent.early`, and it ignores them once it
  has sent it (`Runtime.placed`). For a video just added they count as ever.
- **Bound again during an ad** (Yahoo after a reload): the content begins at its start afterwards, which the engine takes
  for strayed as well (`Runtime.joining`), until it has sent the video to the others.
- **Another address** (`navigation.ts`): archive.org completes its address once its video plays, and loads the same file from
  another path; others keep a video in a corner while the user looks around. The hub asks the frame (`navigated`): the
  video stays bound unless its element goes away, is hidden or loads another file. `aliasKey` remembers the other address.

## Finding videos
Each scan looks into all open shadow roots, known ones too, as players fill theirs late (VK, archive.org): 0.3 to 1 ms.
Media events don't leave a shadow root, so those with videos are listened to. Of several videos as long as each
other, `ParticipantRecord.place` (index, size, source) tells which one it was.

## The end of a video
Videos ending before the timeline does never reach their end (streaming players close or go on to the next episode
then): the engine sends them `holdAt` (`SyncEngine.holdPoint`, `SYNC.holdMargin` before the end; null for the
videos the timeline ends with) with commands, and again from `tick` when the timeline's end moves. The controller
pauses itself there (`HoldPoint`: timer, plus each `timeupdate`) as a command of its own. From the hold point on, the
engine treats the video as past its range (status "Finished").
Embedded players loop their videos (Streamable): `loop` is off while a video is bound, or its start would take everyone
along.

## Restoring a video
When restoring a streaming video, wait for its first frame before seeking, 20 s at most (`loadingFirstFrame`,
`loadeddata`): sent elsewhere earlier, YouTube keeps fetching only its own resume position and never loads Unison's.
Manual adds and metadata-only preloads don't wait. Ask the `preload` attribute for those, not the property: YouTube sets
none, which reads as `auto` in Firefox and `metadata` in Chrome, where the wait never applied (Jan 2027: connected with
only its length known, it got stuck or took long in most reloads; with a first frame, never).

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
Ads in an element of their own, in front of the waiting content, count as well (`adOver`: shorter, 3 minutes at most, covering
60 % of it). An ad often pauses the video before it can be told: `PlaybackReport.resumes` says that the video is meant to go
on afterwards, and everyone waits for it instead of staying paused.
Ads: `src/content/video/interruptions.ts` (page adapters, YouTube's `ad-showing`, visible ad labels/countdowns from
`src/core/page/ad-labels.ts`, shorter duration; not for adapters that tell the content). Labels count only if seen
with ancestors' opacity (Paramount+ fades its badge's container and keeps it) and while some video in the player plays
(pause ads); not at all for adapters that tell the content (`tellsContent`). Captions in the page
(`src/content/page/subtitles.ts`) need a caption word of their own in a name (`src/core/page/caption-names.ts`; titles
are named "subTitle"/"subtitle" too) and no episode label; their text leaves out transparent copies and style sheets
(`visibleText`). Native cue rendering of a moved video is hidden in the page player (`NATIVE_CUES`); CDP doesn't
report `::cue` matches, so it is checked by eye. Next episode: URL change (hub) or a reload of the element with another
duration that isn't an ad (`ControllerHost.changed`, the agent tells the new duration along with the lost binding, so
the hub doesn't rebind the old candidate).

## Known limitations
- A page that loads nothing until its video is played (archive.org) is found again after a reload only once it is played.
- A muted video in a tab nobody clicked in skips for a moment each time Chrome pauses it.
- A play or pause in a page with nothing pressed, right after a command of Unison's (within `COMMAND_ECHO_MS`), is
  taken for the player undoing the command once the player was seen acting on its own (Prime Video): such a media
  key press is then undone.
- A Netflix ad break reached while its tab was in the background was seen waiting until the tab was shown; the others
  wait with it (for 3 minutes at most).
- Volume sliders set the `<video>` element directly: players that keep their own volume (YouTube) show the old level
  in their own slider. Unmuting a video that started muted may pause it under the autoplay policy ("Needs a click").
