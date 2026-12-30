/** Store images. `component` is a file in `promo/scenes/`; `id` is the output file name. */
export interface Scene {
  id: string
  component: string
  width: number
  height: number
}

export const scenes: Scene[] = [
  {
    id: 'promo-small',
    component: 'Banner',
    width: 440,
    height: 280,
  },
  {
    id: 'promo-marquee',
    component: 'Banner',
    width: 1400,
    height: 560,
  },
  {
    id: 'screenshot-1-overview',
    component: 'Banner',
    width: 1280,
    height: 800,
  },
  {
    id: 'screenshot-2-main-video',
    component: 'StepMain',
    width: 1280,
    height: 800,
  },
  {
    id: 'screenshot-3-add-movie',
    component: 'StepAdd',
    width: 1280,
    height: 800,
  },
  {
    id: 'screenshot-4-line-up',
    component: 'StepLineUp',
    width: 1280,
    height: 800,
  },
  {
    id: 'screenshot-5-player',
    component: 'StepPlayer',
    width: 1280,
    height: 800,
  },
]

/**
 * Where `pnpm promo:render --docs` copies each render, by kind of render and then by scene id (service id for pills,
 * store id for badges, `*` for any). Folders are relative to the repository; `{theme}` is the rendered theme. Renders
 * not listed stay in `promo/out/` only.
 */
export const docsFolders: Record<'opaque' | 'transparent' | 'pills' | 'badges', Record<string, string>> = {
  /** Store images: not in the docs. */
  opaque: {},
  /** The README's Getting started screenshots. */
  transparent: {
    'screenshot-2-main-video': 'docs/images/{theme}',
    'screenshot-3-add-movie': 'docs/images/{theme}',
    'screenshot-4-line-up': 'docs/images/{theme}',
    'screenshot-5-player': 'docs/images/{theme}',
  },
  /** The README's service pills under the description. */
  pills: {
    '*': 'docs/images/{theme}/services',
  },
  /** The README's store badges. */
  badges: {
    '*': 'docs/images/{theme}/stores',
  },
}
