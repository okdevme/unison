# AGENTS.md

WXT + Vue 3 + shadcn-vue (Tailwind v4) browser extension syncing `<video>` playback across tabs. `README.md` is
for end users (features, usage, store links); keep internals here. If an untracked `AGENTS.local.md` exists, read it
too: it holds notes for the local machine and user.

## Guidelines
- Sound stays in the tabs: the player shows pictures only, and cards set the volume of the tab's `<video>`
  (`src/ui/videos/VolumeControl.vue`, `set-volume`). Keyboard shortcuts exist in the Unison Player only; keys pressed on
  a card's volume slider stop there.
- Prefer generic sync logic over per-site adapters. Supported targets: YouTube, Netflix, Prime Video, HBO Max,
  Disney+, Paramount+ and Apple TV (Hulu has an adapter but isn't advertised), plus any site with a plain `<video>`.
- `README.md` describes the product in UI terms only. Update it when user-visible behaviour changes.
- Every user-visible change gets a changeset (`.changeset/<name>.md`, `"unison": patch|minor`): one short sentence
  for users, no internals. When the change is limited to one part of the extension, write it as
  "{Part}: {change}" (e.g. "Player: Show cross-origin videos whose server allows CORS"); parts are Player, Popup,
  Side panel, Panel (both).
- Changesets describe the net user-visible change from `main`, not each step of branch development. Fixes for bugs
  introduced on the same branch belong to the original change's changeset, not a separate fix entry. Before adding
  or keeping a changeset, compare with `main` and remove entries already released there.
- Commits: Conventional Commits subject (`fix(player): ...`) without a body.

## Commands
- Verify: `pnpm lint` (`@antfu/eslint-config`, `pnpm lint:fix` to autofix), `pnpm typecheck` (vue-tsc, needs
  `.wxt/` from `pnpm wxt prepare`/postinstall), then `pnpm test`.
- Single unit test: `pnpm vitest run tests/unit/core/sync/engine.test.ts -t "<name>"`.
- `pnpm test:e2e` builds Chrome first. Playwright runs against `.output/chrome-mv3`, so after code changes
  run `pnpm build:chrome` before `pnpm exec playwright test -g "<name>"`.
- TypeScript is pinned to 6.0.x: `typescript-eslint` needs `<6.1`, `@vitest/eslint-plugin` needs `>=6`.
- Pre-commit hook (simple-git-hooks + lint-staged) runs `eslint --fix` on staged files. After changing the hook
  config, run `pnpm simple-git-hooks`. `SKIP_SIMPLE_GIT_HOOKS=1` skips it.

## What to read
The rest of the notes are in the `AGENTS.md` closest to the code, and in `docs/agents/`. Some agents load the former by
themselves, some don't: read what matches your task before you change anything.

| Working on | Read |
| --- | --- |
| Timeline, drift, barriers, start times (`src/core/sync`) | `src/core/sync/AGENTS.md` |
| Finding and driving videos, user actions, ads, subtitles, next episodes (`src/content/video`, `src/content/page/subtitles.ts`, `src/core/page`) | `src/content/video/AGENTS.md` |
| A site's own player (`src/content/page-world`, `src/core/page/media-protocol.ts`) | `src/content/page-world/AGENTS.md` and `src/content/video/AGENTS.md` |
| Sending pictures to the player (`src/content/mirror`) | `src/content/mirror/AGENTS.md` |
| The player: store, layouts, controls, shortcuts (`src/player`, `src/core/layout`) | `src/player/AGENTS.md` |
| Showing pictures (`src/player/pictures`, `src/core/timing`, `src/core/pictures`) | `src/player/pictures/AGENTS.md` |
| The player in a page, switching players (`src/page-player`, `src/background/players.ts`, `src/content/page/tab-look.ts`) | `src/page-player/AGENTS.md` |
| e2e tests | `tests/e2e/AGENTS.md` |
| Store and README images | `promo/AGENTS.md` |

In depth, with measurements and what was tried and left:

| Topic | Read |
| --- | --- |
| Pictures sent as frames (packed or bitmaps), and the relay they go through | `docs/agents/frames.md` |
| The WebRTC fallback, encoders, how late pictures are | `docs/agents/webrtc.md` |
| Firefox playing videos of 1440p and more once more (`src/core/copy`, `copy-picture.ts`, `tap.ts`) | `docs/agents/firefox-copies.md` |
| Lost or uneven pictures: beats, the stage, when tabs read pictures (`src/core/timing`) | `docs/agents/screen-timing.md` |
| The same in Firefox: its decoder, late ticks, the pulse | `docs/agents/firefox-screen.md` |
| Debugging the hub, real sites and hidden tabs, measuring pictures and CPU | `docs/agents/debugging.md` |

**Adding notes:** put them in the closest `AGENTS.md`, and measurements, reasons and what was tried and left in
`docs/agents/`. This file is loaded in every session: keep it under 200 lines, with only what concerns most tasks. When
files move, update the paths in all of these.

## How it works

```
content script (every frame) ── runtime messages ──► background (SyncEngine) ◄── port ── popup / side panel / player
```

- **Content script** (`src/content`) finds `<video>` elements (open shadow roots and iframes included), reports them,
  and drives the bound one: reports playback state, applies commands, and tells user actions apart from its own.
  Seeks, plays and pauses made with the page's own controls are user actions like any other.
- **Background** (`src/background`, the hub) owns the session, persists it to `storage.local`, polls bound videos,
  and rebinds videos after reloads or navigation. A video is recognised as "the same" by its tab URL (`urlKey`:
  YouTube video id; elsewhere origin + path + identifying query params) plus its duration, and by its place among
  videos as long as it.
- **SyncEngine** (`src/core/sync/engine.ts`) keeps a single timeline in main-video time; each synced video maps to it as
  `local = timeline − offset`.
- **Persistence:** tab reloads and SPA navigation away and back rebind the video and align it. After a service worker
  restart, content scripts keep their binding and re-attach. After a browser restart, the session is restored paused
  and videos rebind when their pages are opened again. Closing the main video's tab (or removing it) ends the
  session; closing a whole window keeps the videos, in case the browser is shutting down.
- **Unison Player** (`src/player`, `player.html`) is another UI client of the hub; the page player
  (`src/page-player`) is the same app mounted in the page of a video that can't be mirrored.

## Architecture notes
- Entrypoints are in `src/entrypoints/`: background, content script (all frames), popup, sidepanel, player. Popup
  and side panel both mount `src/panel/App.vue`; the player tab mounts `src/player/PlayerApp.vue`.
- Directories in `src/` follow where code runs, and group files by feature inside. `src/core` holds the shared contracts
  (`protocol.ts`, `types.ts`) and logic without extension APIs, by topic: it imports from nothing outside it.
  `src/content/page-world` is installed in the pages' own (MAIN) world, `src/player/pictures/worker` runs in the
  player's workers (the page uses `painter.ts` as well), `src/panel` is only for popup and side panel, `src/ui` is
  shared with the player. Import with `./` from the same directory or below, otherwise with `@/`. Keep `components`,
  `composables`, `hooks` and `utils` directories out of the top of `src/` for own code: WXT auto-imports from them.
- Naming: in code the main video is `anchor` and synced videos are `follower`s. Follower time =
  `timeline − offset`, and `offset === null` means "awaiting offset". In the UI, always say "Main video" /
  "Synced videos", never use reaction/movie wording. "Offset" is internal only: never show it in the UI. Use
  "Starts at" (or variants such as "Starts 1s later", "Start time", "Awaiting start").
- `Hub` (`src/background/hub.ts`) routes messages and tab events, and owns what its parts read: `Bindings` finds the
  participants' videos again, `Players` opens, closes and hands over players, `Highlights` outlines videos in their
  pages, `viewState` (pure, `view.ts`) builds what the UI shows.
- New UI actions go through four places: the `UiMessage` union in `src/core/protocol.ts`, `Hub.onUiMessage` in
  `src/background/hub.ts`, `send(...)` in `App.vue`, and the component emits
  (`VideoList.vue` → `ParticipantCard.vue` → `OffsetControl.vue`). Card buttons live in `src/ui/actions/`; each
  place passes the ones it needs into the card's `#actions` slot.

## UI
- `src/components/ui/` contains generated shadcn-vue components. If the `shadcn-vue` CLI fails (e.g. behind
  an HTTPS proxy), fetch `https://shadcn-vue.com/r/styles/new-york-v4/<name>.json` manually and fix `cn` imports to
  `@/lib/utils`.
- Tooltips use `src/ui/Tip.vue` (`<Tip text="...">` around one element; `TooltipProvider` is in `App.vue`). Don't use native
  `title` attributes. Wrap disabled buttons in a `<span>`, otherwise the tooltip never fires.
- Never put a `DropdownMenuTrigger` inside a `Tip` or `HoverCardTrigger`: the menu injects their popper and opens
  off-screen. Put the `Tip`/hover card around a `<span>` holding the whole `DropdownMenu`.

## Testing
- Unit tests mirror `src/`: `src/core/sync/engine.ts` is tested by `tests/unit/core/sync/engine.test.ts`. What
  several of them share is in `tests/unit/helpers/`.
- Automated tests run on local fixtures only. Real sites, browser-restart restore and the "window closed during
  shutdown" path are verified by hand.

## Known limitations
- One video per tab.
- Firefox has no Chrome-style side panel (the sidebar is used).
