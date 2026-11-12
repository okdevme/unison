# Unison

Browser extension that keeps videos in different tabs playing in sync — e.g. a reaction video and the original it
reacts to. Works with any site that uses a regular `<video>` element; no per-site setup required.

## Usage

1. Open a tab with a video, open Unison (toolbar icon) and press **Use as main video**.
2. Open the other video in another tab, open Unison and press **Add to sync**.
3. Set the offset — the main video position at which the second video starts:
   - type it (`83.5`, `1:23.5`, `1:02:03`, negative values allowed),
   - press **Match current** to line up the current positions, or
   - just start the second video at the right moment while the main video plays.
4. Fine-tune with the chevron buttons around the offset: left ones add 100 ms / 1 s (this video falls behind), right
   ones subtract them (this video moves ahead). The **×** next to the offset clears it to set it again.

Offsets are remembered per main video / synced video pair: adding the same pair again restores the last offset.
Clearing an offset with **×** also forgets it.

After that, play / pause / seek / speed changes on **any** synced video are mirrored to all others. If a video
buffers or shows an ad, the others pause and everything resumes together with the offsets intact.

The pause button in a synced video's card pauses only that video: it keeps its offset, shows as **Paused** and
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
  card with the offset controls. Videos can be dragged and resized right away; edges and centers snap, resizing keeps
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

## How it works

```
content script (every frame) ── runtime messages ──► background (SyncEngine) ◄── port ── popup / side panel
```

- **Content script** (`src/content`) finds `<video>` elements (including open shadow roots and iframes), reports
  them, and drives the bound element: reports playback state, applies commands, and tells user actions apart from
  its own (expected-event suppression, ignoring small player-internal seeks).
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
  sent). Each frame is drawn in the animation frame closest to an even grid of the video's frame rate
  (`src/core/pacing.ts`), which holds pictures back by up to 50 ms. Layout geometry lives in `src/core/layout.ts`;
  saved layouts and player preferences are kept in `storage.local`.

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
pnpm typecheck          # type check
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
- Players that break when `currentTime` is set directly (e.g. Netflix) need a site adapter, which is not
  implemented yet.
- Volume sliders set the `<video>` element directly. Players that keep their own volume (e.g. YouTube) still play
  at the new level, but their own slider keeps showing the old one. Unmuting a video that started playing muted may
  pause it under the browser's autoplay policy; it is then marked “Needs a click”.
- Firefox has no Chrome-style side panel; the sidebar is used instead.
- After a browser restart, the browser may block programmatic playback until you click a video once; such videos
  are marked “Needs a click”.
- Unison Player:
  - Protected (DRM) videos and cross-origin videos served without CORS can't be shown; they keep playing in their
    tabs.
  - Chrome stops decoding videos whose tab stayed in the background for a while before the player started showing
    them. The player detects the still picture and offers **Show picture**, which flashes the tab once.
  - Pictures show slightly later than the sound of the tabs: about 10 ms to encode, 10 ms in WebRTC's jitter buffer
    and 15–25 ms of pacing (up to 50 ms), plus the screen's own delay.
  - Pictures are re-encoded by the tabs. Without a hardware encoder, large pictures (4K shown full screen) can fall
    below the frame rate of the original.
  - Firefox support is best effort: `mozCaptureStream` silences the element, so the content script plays the
    captured sound back in the tab.
