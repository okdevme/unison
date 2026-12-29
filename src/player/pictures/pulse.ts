/** The change while the page has a pulse (`setPulse`), and the 2 × 2 pixels that change. */
let pulse: Animation | undefined

/**
 * Has something in the page change at every refresh of the screen, unnoticeably: a dot of 2 × 2 pixels, from 1 to 5 %
 * black and back. In Firefox only.
 *
 * Changes of a page take one or two refreshes to the screen in Firefox, by whether Windows' compositor was at work for
 * another change just before. With pictures at every other refresh (60 fps at 120 Hz), a program that captured the screen 30
 * times a second had half of them come a refresh sooner, on any page but one that shows a plain video, which goes its own way.
 * With a change at every refresh, all take the same time. The animation runs in Firefox's compositor, without the page.
 *
 * Chrome's pictures are no less even than its plain videos without it, and an animation makes them worse.
 */
export function setPulse(on: boolean): void {
  // Chrome only, as in `showsBitmaps`.
  if ('MediaStreamTrackProcessor' in globalThis)
    return
  if (!on) {
    pulse?.cancel()
    return
  }
  if (!pulse) {
    const dot = document.createElement('div')
    dot.style.cssText = 'position: fixed; top: 0; left: 0; z-index: 2147483647; width: 2px; height: 2px; background: #000; opacity: 0; pointer-events: none'
    document.body.append(dot)
    pulse = dot.animate({
      opacity: [0.01, 0.05],
    }, {
      duration: 250,
      direction: 'alternate',
      iterations: Number.POSITIVE_INFINITY,
    })
  }
  pulse.play()
}
