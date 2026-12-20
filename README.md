<p align="center">
  <img src="docs/images/icon.svg" width="96" height="96" alt="Unison icon">
</p>

<h1 align="center">Unison</h1>

<p align="center">
  <b>Watch videos in sync across browser tabs.</b><br>
  Line up a reaction with the movie, a commentary with the match, or any videos on any website.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/youtube.png">
    <img src="docs/images/light/services/youtube.png" alt="YouTube" height="28">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/netflix.png">
    <img src="docs/images/light/services/netflix.png" alt="Netflix" height="28">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/prime-video.png">
    <img src="docs/images/light/services/prime-video.png" alt="Prime Video" height="28">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/hbo-max.png">
    <img src="docs/images/light/services/hbo-max.png" alt="HBO Max" height="28">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/disney-plus.png">
    <img src="docs/images/light/services/disney-plus.png" alt="Disney+" height="28">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/paramount-plus.png">
    <img src="docs/images/light/services/paramount-plus.png" alt="Paramount+" height="28">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/services/apple-tv.png">
    <img src="docs/images/light/services/apple-tv.png" alt="Apple TV" height="28">
  </picture>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/unison/gldhkhpdcagcgfjglipipfighjgjpdgk"><img src="https://img.shields.io/badge/Chrome_Web_Store-Install-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Get Unison on the Chrome Web Store"></a>
  <!-- TODO: Firefox Add-ons link -->
  <img src="https://img.shields.io/badge/Firefox_Add--ons-Coming_soon-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Firefox Add-ons: coming soon">
  <!-- TODO: Microsoft Edge Add-ons link -->
  <img src="https://img.shields.io/badge/Edge_Add--ons-Coming_soon-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white" alt="Microsoft Edge Add-ons: coming soon">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/screenshot-2-main-video.png">
    <img src="docs/images/light/screenshot-2-main-video.png" alt="Pick the main video. Open the reaction video and add it to Unison" width="640">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/screenshot-3-add-movie.png">
    <img src="docs/images/light/screenshot-3-add-movie.png" alt="Add another video. Open the movie or episode in another tab. Click Unison and add it to sync." width="640">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/screenshot-4-line-up.png">
    <img src="docs/images/light/screenshot-4-line-up.png" alt="Press play to sync. Keep the main video playing. Start others at the matching moment. Unison remembers the timing automatically." width="640">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark/screenshot-5-player.png">
    <img src="docs/images/light/screenshot-5-player.png" alt="Watch in Unison Player. All videos in one tab, in a layout of your own. Play, pause or seek and they all follow." width="640">
  </picture>
</p>

## Features

- **Sync any videos.** Play, pause, seek and speed changes on any synced video apply to all of them.
- **Line them up once.** Set when each video starts relative to the main video. Unison remembers it for that pair
  of videos.
- **Wait for each other.** If a video buffers or shows an ad, the others pause, then everything resumes together.
- **Control every tab's volume** from one place, without switching tabs.
- **Unison Player.** See all videos side by side in one tab, with layouts you can arrange, save and reuse.
- **Works where you watch.** Use the toolbar popup, or the side panel that stays open while you use the page.

## Supported services

- **YouTube**
- **Netflix**
- **Prime Video**
- **HBO Max**
- **Disney+**
- **Paramount+**
- **Apple TV**

Unison supports any website with a standard HTML5 player.
Streaming services not listed here may also work with Unison right away.
You can request first-party support for other services on [GitHub](https://github.com/okdevme/unison/issues).

## Development

Unison is built with [WXT](https://wxt.dev), Vue 3 and [shadcn-vue](https://www.shadcn-vue.com/).

```sh
pnpm install
pnpm dev              # Chrome with hot reload
pnpm dev:firefox      # Firefox
pnpm test             # unit tests (Vitest)
pnpm test:e2e         # builds Chrome and runs the Playwright tests
pnpm typecheck        # type check (vue-tsc)
pnpm lint             # ESLint (pnpm lint:fix to autofix)
pnpm build:all        # Chrome, Firefox and Edge builds in .output/
pnpm zip:all          # store archives
```

Architecture, conventions and testing notes are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
