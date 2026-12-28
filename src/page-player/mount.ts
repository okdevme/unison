import type { App } from 'vue'
import type { PagePlayer } from './api'
import type { Embed } from '@/player/embed'
import { createApp, markRaw, shallowRef } from 'vue'
import { SubtitleReader } from '@/content/page/subtitles'
import { EMBED_KEY } from '@/player/embed'
import PlayerApp from '@/player/PlayerApp.vue'
import { shadowStyles } from './styles'

/**
 * What the page sets on the host doesn't reach in. In a layer declared first, so the lowest: the player's own base
 * styles (Tailwind's, in `@layer base`) set the host's font and the like.
 */
const HOST_RESET = '@layer unison-reset{:host{all:initial}}'

/**
 * The page's video brings along the captions the browser draws in it (a showing text track: Apple TV). The player
 * draws them itself, as it does for the others, styled alike and shown as it is asked: the element's own are hidden.
 */
const NATIVE_CUES = 'video::-webkit-media-text-track-container{display:none!important}'
  + 'video::cue{color:transparent!important;background:transparent!important;text-shadow:none!important}'

/** The host element covers the page in the top layer, above whatever the page stacks or clips. */
const COVER: Record<string, string> = {
  'position': 'fixed',
  'inset': '0',
  'width': '100vw',
  'height': '100vh',
  'max-width': 'none',
  'max-height': 'none',
  'margin': '0',
  'padding': '0',
  'border': '0',
  'overflow': 'hidden',
  'background': '#000',
  'display': 'block',
}

/** Keys are the player's while it has focus: the page's own shortcuts would act on them too. */
const KEY_EVENTS = ['keydown', 'keyup', 'keypress'] as const

/**
 * Move `node` before `ref` in `parent`, keeping its state: `moveBefore` doesn't reset a media element (playback, MSE,
 * protected sessions). Reinserting within the same task doesn't pause it either, where `moveBefore` is missing.
 */
function move(parent: Node, node: Node, ref: Node | null): void {
  const target = parent as Node & { moveBefore?: (node: Node, child: Node | null) => void }
  if (target.moveBefore) {
    try {
      target.moveBefore(node, ref)
      return
    }
    catch {
      // Not movable here (another document): insert it instead.
    }
  }
  parent.insertBefore(node, ref)
}

/**
 * Where the host goes. Pages that show their player in a modal dialog (Apple TV) make everything outside it inert, the
 * top layer included: the host goes into that dialog then.
 */
function hostParent(video: HTMLVideoElement): Element {
  const own = video.closest('dialog')
  if (own?.matches(':modal'))
    return own
  const modals = Array.from(document.querySelectorAll('dialog')).filter(dialog => dialog.matches(':modal'))
  return modals.at(-1) ?? document.documentElement
}

class MountedPlayer {
  private readonly host = document.createElement('unison-player')
  private readonly placeholder = document.createComment('unison-player')
  private readonly app: App
  private readonly abort = new AbortController()
  private readonly subtitles: SubtitleReader
  /** The tile the video is in, null while it is in its page. */
  private slot: HTMLElement | null = null
  private closed = false

  constructor(
    readonly participantId: string,
    readonly video: HTMLVideoElement,
    private readonly onClose: () => void,
    css: string,
  ) {
    const signal = this.abort.signal
    for (const [name, value] of Object.entries(COVER))
      this.host.style.setProperty(name, value, 'important')
    this.host.setAttribute('popover', 'manual')
    // Closed: page scripts don't get to the pictures of other tabs shown inside.
    const shadow = this.host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(`${HOST_RESET}\n${shadowStyles(css)}\n${NATIVE_CUES}`)
    shadow.adoptedStyleSheets = [sheet]

    const root = document.createElement('div')
    root.className = 'dark text-foreground fixed inset-0 overflow-hidden bg-black text-base antialiased outline-none select-none [color-scheme:dark]'
    // Focusable, so that clicks anywhere in the player keep the keys in it.
    root.tabIndex = -1
    const mountPoint = document.createElement('div')
    const portal = document.createElement('div')
    root.append(mountPoint, portal)
    shadow.append(root)
    for (const type of KEY_EVENTS)
      this.host.addEventListener(type, e => e.stopPropagation(), { signal })
    // The player covers the page, but the page may still move focus to its own elements (players do on play and
    // pause), which would take the keys: focus goes back to where it was in the player.
    let focused: HTMLElement = root
    shadow.addEventListener('focusin', (e) => {
      if (e.target instanceof HTMLElement)
        focused = e.target
    }, { signal })
    const refocus = () => (focused.isConnected ? focused : root).focus({ preventScroll: true })
    document.addEventListener('focusin', (e) => {
      if (e.target !== this.host)
        refocus()
    }, { signal, capture: true })
    // Focus left for nowhere (the page's body), or its element went away (a button replaced on click), which fires
    // nothing: keys would go to the page.
    const lost = () => {
      if (!this.closed && document.activeElement !== this.host)
        refocus()
    }
    shadow.addEventListener('focusout', (e) => {
      if (!(e as FocusEvent).relatedTarget)
        setTimeout(lost)
    }, { signal })
    const fixup = new MutationObserver(() => {
      if (!focused.isConnected)
        lost()
    })
    fixup.observe(shadow, { childList: true, subtree: true })
    signal.addEventListener('abort', () => fixup.disconnect())
    // Modal menus and dialogs (reka's dismissable layers) block the pointer outside them by setting `pointer-events:
    // none` on the document's body, which the player, outside the body and reset, doesn't inherit; while they do, the
    // layers carry `pointer-events` of their own. The player's root takes the body's part then.
    const trap = new MutationObserver(() => {
      const layers = shadow.querySelectorAll<HTMLElement>('[data-dismissable-layer]')
      const modal = Array.from(layers).some(layer => layer.style.pointerEvents !== '')
      const value = modal ? 'none' : ''
      // Only on change: setting it notifies this observer again.
      if (root.style.pointerEvents !== value)
        root.style.pointerEvents = value
    })
    const STYLE = ['style']
    trap.observe(shadow, { childList: true, subtree: true, attributeFilter: STYLE })
    signal.addEventListener('abort', () => trap.disconnect())

    const size = shallowRef({ width: video.videoWidth, height: video.videoHeight })
    const subtitles = shallowRef<string | null>(null)
    const updateSize = () => (size.value = { width: video.videoWidth, height: video.videoHeight })
    video.addEventListener('resize', updateSize, { signal })
    video.addEventListener('loadedmetadata', updateSize, { signal })
    // Captions are drawn by the player around where the video was.
    this.subtitles = new SubtitleReader(
      video,
      text => (subtitles.value = text),
      () => (this.placeholder.isConnected ? this.placeholder.parentElement : null),
    )

    const embed: Embed = markRaw({
      participantId,
      size,
      subtitles,
      place: slot => this.place(slot),
      release: slot => this.release(slot),
      root,
      portal,
      close: () => this.close(),
    })
    hostParent(video).append(this.host)
    this.host.showPopover()
    this.app = createApp(PlayerApp)
    this.app.provide(EMBED_KEY, embed)
    this.app.mount(mountPoint)
    root.focus()
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    this.abort.abort()
    this.subtitles.dispose()
    this.app.unmount()
    this.putBack()
    if (this.host.matches(':popover-open'))
      this.host.hidePopover()
    this.host.remove()
    this.onClose()
  }

  private place(slot: HTMLElement): void {
    if (this.closed || slot === this.slot)
      return
    if (!this.slot && this.video.parentNode)
      this.video.parentNode.insertBefore(this.placeholder, this.video)
    this.slot = slot
    move(slot, this.video, null)
  }

  private release(slot: HTMLElement): void {
    if (slot === this.slot)
      this.putBack()
  }

  /** Back where the page had it. */
  private putBack(): void {
    this.slot = null
    const parent = this.placeholder.parentNode
    if (parent)
      move(parent, this.video, this.placeholder)
    this.placeholder.remove()
  }
}

/** The page player of this frame; `css` is the player's stylesheet. */
export function createPagePlayer(css: string): PagePlayer {
  let mounted: MountedPlayer | null = null
  return {
    open(participantId, video) {
      if (mounted?.participantId === participantId && mounted.video === video)
        return
      mounted?.close()
      const player = new MountedPlayer(participantId, video, () => {
        if (mounted === player)
          mounted = null
      }, css)
      mounted = player
    },
    close(participantId) {
      if (!participantId || mounted?.participantId === participantId)
        mounted?.close()
    },
  }
}
