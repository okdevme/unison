# Unison Player

- `store/player.ts` is the store shared by player and edit mode (provided once, returned
  as `reactive`, so no `.value` through `usePlayer()`), put together from `arrangement.ts` (the shown layout and which
  video is in which slot), `layout-actions.ts`, `memory.ts` (per main video, handover), `saved.ts` and `playback.ts`.
- Layout geometry, snapping and slot bookkeeping are pure in `src/core/layout/`; saved layouts, drafts and undo live in
  `src/player/store/library.ts`. Both are unit-tested. `order[i]` is the video of slot i (null = empty slot):
  edits of the shown layout remap it by slot id (`remapOrder`), switching layouts keeps the indexes. Auto slots
  have ids `auto:<participantId>`; changing Auto first clones it into a new unsaved layout.
- Tiles of videos without a picture are hidden along with the controls (`inactive`), except those waiting for a click. No
  tile, no size to send pictures at: until a video has a picture, `viewOf` (`pictures/mirror.ts`) asks for one all the
  same. Without that, a reloaded video stayed away until the pointer moved.
- The player's playhead (`usePlayhead` in `src/player/store/playback.ts`) moves in steps on a timer: by a device pixel of
  a timeline as wide as the window, or a second, and at most 4 times a second, and rests while the controls are hidden
  (`docs/agents/screen-timing.md`; `aria-valuenow` rests with it). Moved in every animation frame, it repainted the
  whole player at the screen's rate (165 Hz), which cost Firefox about 2 % of a 12-thread CPU. Seek from `player.now()`,
  the exact position, not from the playhead.
- Player shortcuts are declared with TanStack `defineAppHotkeys` in `src/player/composables/hotkeys.ts`; show them with
  `useShortcut()` (`<Tip :shortcut>`, `DropdownMenuShortcut`). Reka menus handle keys on `window`, after the
  document listeners, so player shortcuts pause while a menu is open (`useMenuOpen`); dialogs get an exclusive
  `HotkeysProvider` scope in `PlayerRoot.vue`.
- The player is always dark (`<html class="dark">` in `src/entrypoints/player/index.html`).
