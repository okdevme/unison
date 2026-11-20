# Unison

Browser extension that keeps videos in different tabs playing in sync — e.g. a reaction video and the original it
reacts to. Works with any site that uses a regular `<video>` element; no per-site setup required.

## Usage

1. Open a tab with a video, open Unison (toolbar icon) and press **Use as main video**.
2. Open the other video in another tab, open Unison and press **Add to sync**.
3. Set **Starts at**, the main video position at which the second video starts:
   - type it (`83.5`, `1:23.5`, `1:02:03`, negative values allowed),
   - press **Match current** to line up the current positions, or
   - just start the second video at the right moment while the main video plays.
4. Fine-tune with the chevron buttons around it: left ones (**Delay video**) add 100 ms / 1 s, so this video falls
   behind; right ones (**Advance video**) subtract them, so it moves ahead. **Clear** (×) empties it to set it again.

Start times are remembered per main video / synced video pair: adding the same pair again restores the last one.
Clearing it also forgets it.

After that, play / pause / seek / speed changes on **any** synced video are mirrored to all others. If a video
buffers or shows an ad, the others pause and everything resumes together, still lined up. If a video's page moves on
to another video (the next episode playing on its own), that video shows as disconnected; going back to it connects it
again.

Streaming services work like any other site: Netflix, Prime Video, Max, Disney+, Paramount+, Hulu and Apple TV.
Their videos are protected, so the Unison Player shows them in their own pages (see below).

The pause button in a synced video's card pauses only that video: it keeps its start time, shows as **Paused** and
takes no part in the sync until it is played again, from its card or in its own tab. It then jumps to the current
position of the others. Played in its tab while the others are paused, it starts them too, as any synced video does.

Every card has a volume slider for its video, the main one included. It sets the volume of the `<video>` element in
its tab (1 % steps with the mouse, 5 % with the arrow keys), and the speaker icon mutes or unmutes it. Changes made in
the tab show up in the card. Disconnected videos have no slider.

The **side panel** button in the popup opens Unison in a panel that stays open while you interact with the page.

### Unison Player

Once a main video and at least one synced video are set up, **Open Unison Player** at the bottom of the popup opens
(or brings back) a tab that shows all videos together. The videos keep playing in their own tabs, which also keep
the sound: the player shows their pictures and subtitles and controls playback for all of them. The card of a
hovered video sets the volume of its tab.

Player layouts have at most **10 slots**, including Auto. More videos can stay synced in Unison; videos without a
slot remain in the layout's video list and can be dragged onto an existing slot to replace its video.

- **Player mode**: regular player controls, a timeline with a lane per video, and the main video next to the
  play button, which opens the video list of the Unison popup. The layout button opens the layouts next to the slots
  of the shown one: drag a slot by its number to reorder the slots (and their stacking), drag a video by its handle
  onto another slot to swap them, the eye hides a video while it keeps playing and its place, **+** adds a slot for
  a video that has none. While it is open the canvas shows the slots as the editor does. Hovering a video shows its
  card with its start time controls. Videos can be dragged and resized right away; edges and centers snap, resizing keeps
  the picture ratio unless Ctrl is held. A click plays or pauses, a double click toggles full screen. Inactive videos,
  which take no part in the sync right now (awaiting their offset, reconnecting, paused on their own, before their
  start or after their end) and hidden videos are hidden while the controls are (Auto then leaves no place for them), and faded until
  hovered.
- **Layouts**: **Auto** fits the videos to the window. Changing it starts a new unsaved layout; unsaved layouts and
  changes are marked with a yellow dot and can be saved from its hover card. The picked layout is remembered for the
  main video and as the default.
- **Edit mode** (pencil button or `E`, `Esc` to leave): slots in stacking order, the layout list, name, aspect ratio
  and undo/redo. The slots there work like in the layout popover; removing a slot leaves its video without one.
  Double-click expands a slot, right-click adds one under the pointer. In full screen, `Esc` leaves the editor first
  (Chromium, through the Keyboard Lock API).
- `?` lists every keyboard shortcut; playback keys follow YouTube (`K`/`Space`, `J`/`L`, arrows, `0`–`9`, `<`/`>`,
  `,`/`.`, `F`, `C`).
- **Protected videos** (DRM, such as Prime Video or Netflix) are marked with a red shield on their cards, green
  while the Unison Player is open in their page. Their picture can't be shown in the player tab, so with one in the
  session, **Open Unison Player** opens the player inside that video's own page, covering it, with the page's video in
  its slot and the other videos mirrored next to it. With several, it asks which page first (the button reads "Open
  Unison Player…"); its menu still opens the player in a separate tab. Tiles of such videos (and of cross-origin
  videos without CORS) have **Watch in its tab**, which moves the player there. The player works in a page as in its
  own tab (layouts, edit mode, menus, shortcuts, full screen); the × next to its name at the top left, or `Esc`
  (after leaving full screen and edit mode), puts the video back into the page's own player, still playing.
- **One player at a time**: opening it elsewhere closes the open one, which hands its unsaved layouts, undo history,
  selected layout and mode over to the new one. Unsaved layouts are only dropped when the player is closed by hand
  (closing its tab or page asks first, as does × with unsaved layouts). The open button brings an open player to the
  front, and is left out in the player's own tab.

## How it works

```
content script (every frame) ── runtime messages ──► background (SyncEngine) ◄── port ── popup / side panel
```

- **Content script** (`src/content`) finds `<video>` elements (including open shadow roots and iframes), reports
  them, and drives the bound element: reports playback state, applies commands, and tells user actions apart from
  its own (expected-event suppression, ignoring small player-internal seeks).
  - Players with a play state of their own (Prime Video) pause the element while they fetch a new position, play it
    again afterwards, and undo plays and pauses made while they do. After a seek or a command, the controller lets the
    player settle (`src/content/controller.ts`): the video is reported in the state it is meant to end in, the player's
    own plays and pauses meanwhile are not taken for the user's (a key or pointer press in the page is), and a command
    the player undid is applied again once it is done. Players that load a seek made while paused only once the
    element plays or pauses (Prime Video) get a play and pause that the browser cuts short.
  - The page's own controls drive the timeline: a seek, play or pause made with them is reported like any other user
    action. Players driven through an adapter (below) move the content before their element (Netflix pauses the
    element first, then seeks it); such a jump of the content is reported as the user's seek as soon as it shows, also
    while paused, when the element tells nothing.
  - Ads (`src/content/interruptions.ts`): the page's player says so, a visible ad label or countdown in the player
    around the video ("Ad", "Ad 1 of 2", an element named like an ad part with a figure in it), or a clearly shorter
    duration. Labels count only where they are seen (players fade out the container of their ad badge and keep it:
    Paramount+) and while a video plays in the player (ads shown over a paused video, "pause ads", interrupt nothing),
    and not at all for players whose adapter tells the content and its ads (Paramount+ keeps its pause ad's label up
    while the video plays in the Unison Player).
    The player's own play right after an ad is not the user's.
  - Next episode: the tab's URL changes (handled by the background), or the element loads a video of another duration
    that isn't an ad. The binding ends and the video shows as disconnected.
  - Streams made to look live (an endless duration: Hulu) take their length from the page's timeline, the slider in
    its player at the video's position or named like one (`src/content/timeline.ts`). Captions and sliders are looked
    for in the player's shadow roots too (`src/content/shadow.ts`; Disney+ draws its captions in one).
  - Captions drawn by the page (`src/content/subtitles.ts`): known players' boxes, else elements named with a caption
    word of their own (`subtitles`, `caption`, `timedtext`, `timed-text`, `cc`, `cue`; `src/core/caption-names.ts`).
    Titles named alike (`subTitle`, `subtitle-text` holding "S1, E1 · Pilot") are left out. Only what is seen is read:
    transparent copies (Paramount+ measures its lines with one) and style sheets in the box (Hulu's) are left out.
  - Players whose element can't be driven or read as is get an adapter in the page's own world
    (`src/content/page-media.ts`, asked synchronously through DOM events by `src/content/media.ts`); seeks, plays and
    pauses go through the page's player then:
    - Netflix: its player breaks as soon as `currentTime` is set, and its element plays the content with the ads played
      so far stitched in, in windows of their own length (`PlaygraphClock`, `src/core/playgraph.ts`).
    - Disney+ (BAMTech's `disney-web-player`): its element's timeline is rebuilt on every seek, with slates or ads ahead
      of the content, and its player plays again an element paused behind its back. The content position is anchored
      to the element's time whenever the player tells its own (`AnchoredClock`, `src/core/anchored-clock.ts`).
    - Avia (Paramount+, its API on the element as `player`): ads stitched into the stream; content and stream times as
      Netflix's.
    - Hulu: its player plays again an element paused behind its back, and clamps seeks of the element to what it has
      loaded. Its element may run ahead of the content (by where its stream starts) and its seeks pass through other
      positions, taking seconds: the content position is its player's (`getCurrentTime()`), anchored to the element's
      time (`AnchoredClock`), and a seek of Unison's is told as its target until the player gets there.
    - Pages that replace the element's own `play` and `pause` (Apple TV, which keeps a rate of its own and plays again
      an element paused natively): content scripts don't see such changes, so the page's versions are called.
- **Background** (`src/background`) owns the session, persists it to `storage.local`, polls bound videos, and
  re-binds videos after reloads or navigation. A video is recognised as "the same" by its tab URL (YouTube: video
  id; elsewhere origin + path + identifying query params) plus its duration.
- **SyncEngine** (`src/core/engine.ts`, pure and unit-tested) keeps a single timeline in main-video time. Each
  synced video maps to it as `local = timeline − offset`.
  - User actions on any video move the timeline; everyone else is aligned to it.
  - The main video drives the timeline clock; others are drift-corrected by nudging `playbackRate` (±5 %), or by
    seeking when off by more than 1 s (0.25 s for players that reset the rate).
  - A video waiting for data for more than 400 ms, or playing an ad, triggers a barrier: all pause at the
    same timeline position and resume together once every video is ready.
  - Videos outside their range (before their start, after their end) are held paused and start automatically.
    A video that plays to its end finishes normally. Once every video has finished, the timeline stops, and
    "Play all again" starts over from the start of the earliest video.
  - Disconnected videos are retried until their tab is closed or they are removed; the others keep playing.
- **Unison Player** (`src/player`, page `player.html`) is another UI client of the background. For each bound video
  it opens a port straight to the video's frame; the content script reads each frame of the element once
  (`new VideoFrame(video)` into a `MediaStreamTrackGenerator`, `captureStream()` where that is missing) and
  sends the picture over a local WebRTC connection, along with the picture size and the shown subtitles (the showing
  text track, or the caption element of the site's player). Hidden tabs get no animation frames, and many players
  draw their subtitles in them, so while mirrored, a hidden page's frame callbacks run from a timer instead
  (`src/content/animation.ts`, in the page's own world). The player reports the device pixels each picture is
  shown at, and the tab encodes it at that size (never larger than the original), at a high bitrate, with a hardware
  encoder when the device has one and without WebRTC's own resolution/frame-rate adaptation (`src/core/encoding.ts`).
  Pictures no tile shows are paused. In Chrome the player draws the received frames into canvases
  (`src/player/picture.ts`) rather than playing them in `<video>` elements: Chrome halves the screen's refresh rate
  once two WebRTC videos are on screen, and frames arrive unevenly (captured unevenly by the tabs, then encoded and
  sent). Frames are paced by their capture timestamps (RTP) on an even grid and held back by a small lag covering
  how unevenly they arrive, about 25 ms, at most 50 ms (`FrameSchedule` in `src/core/pacing.ts`); each is drawn in
  the first animation frame from when it is due. Layout geometry lives in `src/core/layout.ts`; saved layouts and
  player preferences are kept in `storage.local`.
- **Page player** (`src/page-player`, script `content-scripts/page-player.js`) is the same player mounted in the page of a video that
  can't be mirrored. The background injects it into the video's frame on demand; it mounts in a closed shadow root
  of a top-layer `<unison-player>` element and moves the page's own `<video>` into its slot with `moveBefore`
  (which keeps playback and protected sessions going), and back on close. Nothing in it is specific to a site. Pages
  that show their player in a modal dialog (Apple TV) make everything outside it inert, the top layer included: the
  element goes into that dialog then. Captions the browser draws in the video itself (a showing text track: Apple TV)
  are hidden there (`::cue`), as the player draws subtitles itself.
  Content scripts can't reach other tabs, so its mirror connections go through the background
  (`src/background/relay.ts`). A video counts as protected once its element has media keys or met encrypted media
  (`PlaybackReport.protected`, remembered on the participant).
- **Players** tell the background they are one when they subscribe (`player.embedded`: the video of their page, or
  null in a tab of their own); the hub keeps one open, exposed as `ViewState.player`. Before closing one for another,
  it asks for its state (`handoff` → `player-state`), keeps it in `storage.session` for a minute, and sends it to the
  next player before its first state (`restore`).

### Persistence and reconnection

- Tab reload / SPA navigation away and back: the video is re-bound automatically and aligned.
- Service worker restart: content scripts keep their binding and re-attach transparently.
- Browser restart: the session is restored paused; videos re-bind when their pages are opened again (the reopen
  button in a card opens the page in a new tab).
- Closing the main video's tab (or removing it) ends the session. Closing a whole window keeps the videos, in case
  the browser is shutting down.

## Development

```sh
pnpm install
pnpm dev              # Chrome with HMR
pnpm dev:firefox      # Firefox
pnpm test             # unit tests (Vitest)
pnpm test:e2e         # builds Chrome and runs Playwright tests against fixture pages
pnpm typecheck       # type check (vue-tsc)
pnpm lint             # ESLint (pnpm lint:fix to autofix)
```

Builds and store archives:

```sh
pnpm build:all        # .output/chrome-mv3, .output/firefox-mv2, .output/edge-mv3
pnpm zip:all
```

`tests/fixtures/clock.webm` is generated by `node scripts/make-fixture-video.mjs`.

Debugging: the background exposes its state as `globalThis.unison` in the service worker console.

### Store images

Chrome Web Store promo tiles (440×280, 1400×560) and screenshots (1280×800) are Vue scenes in `promo/` that render
the real UI (`src/ui/UnisonPanel.vue`) with mock state.

```sh
pnpm promo                        # live preview of all scenes at http://localhost:4518
pnpm promo:render                 # promo/out/dark/*.png
pnpm promo:render --theme light   # promo/out/light/*.png; pass scene ids to render only those
```

- Texts, titles, times and offsets: `promo/content.ts`. UI states per step: `promo/states.ts`.
- Scene list and sizes: `promo/scenes.ts`. `promo/scenes/Banner.vue` adapts to any size with container queries.
- Video stills come from `promo/assets/reaction.jpg` and `promo/assets/movie.jpg`. Replace them to change every scene.
- `ElementHighlight` tracks a real control, keeping its outline and optional cursor attached as the UI changes.
- Popup scenes anchor enlarged `ExtensionPanel` components below the browser toolbar. The sync guide shows starting
  the movie while the main video plays, with `SyncLink` connecting the timestamp and play button. Adjust layouts in
  each scene's styles.

## Known limitations

- One video per tab.
- Streaming services: tested live on Netflix (with ads), Prime Video, Max, Disney+, Paramount+ (with ads), Hulu and
  Apple TV, through Unison's commands and the services' own keyboard controls. Ads were seen on Netflix and Paramount+
  only; Hulu's ads (in an element of their own) and ads on the other services rely on the generic detection. Other
  players that stitch ads into the content's own stream (server-side ad insertion) need an adapter like Netflix's: the
  ad is taken for an interruption, but the element's time includes the ads, so after one the video no longer lines up
  with its start time.
- A play or pause in a page with nothing pressed, right after a command of Unison's (within 150 ms), is taken for the
  player undoing the command once the player has been seen acting on its own (Prime Video): such a media key press is
  then undone.
- A Netflix ad break reached while its tab was in the background was seen waiting until the tab was shown; the others
  wait with it (for 3 minutes at most).
- Volume sliders set the `<video>` element directly. Players that keep their own volume (e.g. YouTube) still play
  at the new level, but their own slider keeps showing the old one. Unmuting a video that started playing muted may
  pause it under the browser's autoplay policy; it is then marked “Needs a click”.
- Firefox has no Chrome-style side panel; the sidebar is used instead.
- After a browser restart, the browser may block programmatic playback until you click a video once; such videos
  are marked “Needs a click”.
- Unison Player:
  - Protected (DRM) videos and cross-origin videos served without CORS can't be shown in the player tab; they keep
    playing in their tabs and can be watched with the others there (**Watch in its tab**).
  - The page player covers only the frame of its video: for a video inside an iframe it fills that iframe. Pages
    that replace their `<video>` element for ads, and Firefox, are not handled or tested yet; a page moving on to the
    next episode disconnects the video.
  - Chrome stops decoding videos whose tab stayed in the background for a while before the player started showing
    them. The player detects the still picture and offers **Show picture**, which flashes the tab once.
  - Pictures show slightly later than the sound of the tabs: about 10 ms to encode, 10 ms in WebRTC's jitter buffer
    and 15–25 ms of pacing (up to 50 ms), plus the screen's own delay.
  - Pictures are re-encoded by the tabs. Without a hardware encoder, large pictures (4K shown full screen) can fall
    below the frame rate of the original.
  - Firefox support is best effort: `mozCaptureStream` silences the element, so the content script plays the
    captured sound back in the tab.
