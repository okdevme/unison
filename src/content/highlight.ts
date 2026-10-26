/** Outlines a video element on the page while the user hovers it in the Unison UI. */
export class Highlighter {
  private overlay: HTMLDivElement | null = null
  private target: HTMLVideoElement | null = null
  private frame = 0

  show(video: HTMLVideoElement | null): void {
    if (!video) return this.clear()
    this.target = video
    if (!this.overlay) {
      const el = document.createElement('div')
      el.setAttribute('data-unison-highlight', '')
      Object.assign(el.style, {
        position: 'fixed',
        zIndex: '2147483647',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        border: '3px solid #8b5cf6',
        borderRadius: '6px',
        background: 'rgba(139, 92, 246, 0.18)',
        transition: 'all 80ms linear',
      } satisfies Partial<CSSStyleDeclaration>)
      this.overlay = el
      document.documentElement.appendChild(el)
    }
    cancelAnimationFrame(this.frame)
    const follow = () => {
      if (!this.target || !this.overlay) return
      const r = this.target.getBoundingClientRect()
      Object.assign(this.overlay.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      })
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
