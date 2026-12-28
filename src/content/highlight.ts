/** Outlines a video element on the page while the user hovers it in the Unison UI. */
export class Highlighter {
  private overlay: HTMLDivElement | null = null
  private target: HTMLVideoElement | null = null
  private frame = 0

  get current(): HTMLVideoElement | null {
    return this.target
  }

  show(video: HTMLVideoElement | null): void {
    if (!video || !video.isConnected)
      return this.clear()
    this.target = video
    if (!this.overlay) {
      const el = document.createElement('div')
      el.setAttribute('data-unison-highlight', '')
      Object.assign(el.style, {
        position: 'fixed',
        left: '0',
        top: '0',
        display: 'none',
        zIndex: '2147483647',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        border: '3px solid #fafafa',
        borderRadius: '6px',
        background: 'rgba(250, 250, 250, 0.18)',
      } satisfies Partial<CSSStyleDeclaration>)
      this.overlay = el
      document.documentElement.appendChild(el)
    }
    cancelAnimationFrame(this.frame)
    const follow = () => {
      if (!this.target || !this.overlay)
        return
      if (!this.target.isConnected)
        return this.clear()
      const r = this.target.getBoundingClientRect()
      // Hidden or collapsed elements report an empty rect at 0,0: don't draw a stray box in the corner.
      if (r.width < 4 || r.height < 4) {
        this.overlay.style.display = 'none'
      }
      else {
        Object.assign(this.overlay.style, {
          display: 'block',
          left: `${r.left}px`,
          top: `${r.top}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
        })
      }
      this.frame = requestAnimationFrame(follow)
    }
    follow()
  }

  clear(): void {
    cancelAnimationFrame(this.frame)
    this.overlay?.remove()
    this.overlay = null
    this.target = null
  }
}
