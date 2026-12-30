# Store images

Chrome Web Store promo tiles (440×280, 1400×560) and screenshots (1280×800) are Vue scenes in `promo/` that render
the real UI (`src/panel/UnisonPanel.vue`) with mock state. The README shows transparent renders of both themes
from `docs/images/{dark,light}/` (`<picture>` by `prefers-color-scheme`), and its service pills and store badges under
the description come from `services/` and `stores/` there. `--docs` copies renders there, as mapped by `docsFolders` in
`promo/scenes.ts`; `--docs` alone renders all of them in both themes.

```sh
pnpm promo                        # live preview of all scenes at http://localhost:4518
pnpm promo:render                 # promo/out/dark/*.png
pnpm promo:render --theme light   # promo/out/light/*.png; pass scene ids to render only those
pnpm promo:render --transparent    # promo/out/dark-transparent/*.png: no page background (alpha), for the README
pnpm promo:render --pills          # promo/out/dark-pills/<service>.png: each service pill (2x, alpha), for the README
pnpm promo:render --badges         # promo/out/dark-badges/<store>.png: each store badge (2x, alpha), for the README
pnpm promo:render --docs           # every README image (docsFolders), both themes, copied into docs/images/
```

- Texts, titles, times, offsets and the player's saved layout: `promo/content.ts`. UI states per step and the
  player's storage: `promo/states.ts`.
- The player scene shows the real `PlayerApp` in an iframe (`promo/player.html`). `promo/vite.config.ts` swaps
  `wxt/browser`, `src/player/pictures/mirror.ts` and `src/player/pictures/picture.ts` for `promo/mocks/` (fixed state,
  in-memory storage, stills as pictures): keep the mocks in step with those modules' exports. The page is laid out at
  `playerStage` (`promo/content.ts`, 16:9) and scaled down, and `promo/player.ts` hides the control bar's video menu,
  too wide for it. The page sets `data-ready` once its pictures show; the renderer waits for it. Code shown in the
  promo can't rely on WXT's auto-imports.
- Scene list and sizes: `promo/scenes.ts`. `promo/scenes/Banner.vue` adapts to any size with container queries.
- Store badges (`StoreBadge.vue`, `stores` in `promo/content.ts`) are rendered for every store with one. The README
  shows only those of stores Unison is in: Firefox Add-ons isn't one yet.
- Video stills come from `promo/assets/reaction.jpg` and `promo/assets/movie.jpg`. Replace them to change every scene.
- `ElementHighlight` tracks a real control, keeping its outline and optional cursor attached as the UI changes.
- Popup scenes anchor enlarged `ExtensionPanel` components below the browser toolbar. The sync guide shows starting
  the movie while the main video plays, with `SyncLink` connecting the timestamp and play button. Adjust layouts in
  each scene's styles.
