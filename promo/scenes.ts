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
