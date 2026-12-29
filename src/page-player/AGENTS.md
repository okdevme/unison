# Page player

Page player (`src/page-player/`, entry `src/entrypoints/page-player.content.ts`): for videos whose picture can't be
mirrored (DRM, other origins), "Watch in its tab" and the popup's default open (`open-player` with a `participantId`)
make the hub inject the player bundle into the video's frame on demand; the agent then mounts `PlayerApp` there, in a
closed shadow root of a top-layer `<unison-player>` popover, and the video's tile moves the page's own `<video>` into
its slot with `moveBefore` (back before a placeholder comment on release or close). Keep it generic, no per-site code.
The player learns of it through `useEmbed()` (`src/player/embed.ts`): content scripts have no `tabs`/`windows`, so
mirror ports go through `MIRROR_RELAY_PORT` in the background, `subscribe` takes the sender tab's window and `wake` is
a hub message. Inside the shadow root: hotkeys listen on the embed root (`HotkeysProvider` default `target`), portals
go to `embed.portal` (`ConfigProvider` `teleportTo`), full screen is the embed root's, `shadowStyles` turns `:root`
into `:host`, `rem` into `px` and `@property` into plain defaults, and `mount.ts` keeps focus in the player (pages
refocus their own elements on play/pause) and mounts the host inside a page's open modal dialog (Apple TV: the rest
of the page, top layer included, is inert). Playwright can't see into the closed root; drive it through the CDP
accessibility snapshot.

## Pictures
The page player's pictures: in Chrome and Firefox each mirrored picture sent as frames uses an extension iframe
(`frames.html`, web-accessible; `FramesHost`
in `src/player/pictures/frames-host.ts`), which runs `raw-worker.ts` on a canvas of its own and takes the frames from
the hub under the picture's token itself: content scripts can't start the extension's workers (a worker URL resolves
against the page) nor reach its shared worker. Don't hand the page player's canvas to such a frame's worker instead
(`transferControlToOffscreen` and `postMessage`): Firefox drew it, but showed the new pictures only while the page
around it repainted (2 to 3 s of controls fading, then a still). Tiles move pictures with `moveBefore` (`place` and
`clear` in `frames-host.ts`), and a frame picture no tile shows waits in the player's root (`park`): a frame taken out
of the page reloads, and its relay is gone then. A keyed handshake transfers a private port for worker messages.
Replying directly to the page would reveal Chrome's stable extension id in the message origin.

## The tab's look
While a page player is subscribed, the hub decorates its tab through the top frame's agent (`decorate-tab`,
`src/content/page/tab-look.ts`): title "Unison Player in {page title}", favicon composed as an SVG
(`src/core/page/tab-icon.ts`) from Unison's icon and the page's favicon, fetched by the background into a `data:` URL.
Undone on the player port's disconnect. The hub strips the prefix and keeps the old favicon of decorated tabs, so
cards show the page's own.

## Its entry
The page player's entry is a content script with `registration: 'runtime'` that nothing registers (the hub injects
it with `executeScript`), not an unlisted script: WXT's dev mode reloads the whole extension on changes to unlisted
scripts, which the player's code is part of, and that ended the player tab's HMR.

## One player at a time
One player at a time, enforced by the hub: players subscribe with `player: { embedded }`, `ViewState.player` names
the open one. Switching asks the old player for its state (`handoff` → `player-state`), closes it (`tabs.remove` or
`close-page-player`, no unload prompt since `handedOff`), and sends the state to the new one before its first
`state` (`restore`, via `storage.session`). Protected videos: `PlaybackReport.protected` (`mediaKeys` or
`encrypted`), kept as `ParticipantRecord.protected`. e2e: `?drm=1` sets Clear Key media keys on the fixture.

## Known limitations
- The page player covers only the frame of its video (for a video inside an iframe it fills that iframe). Pages that
  replace their `<video>` element for ads aren't handled.
