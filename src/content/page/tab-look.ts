import { PLAYER_TITLE_PREFIX, playerTitle } from '@/core/page/tab-icon'

const ICON_LINKS = 'link[rel~="icon" i]'

interface DetachedLink {
  link: HTMLLinkElement
  parent: Node
  next: Node | null
}

/**
 * The title and favicon of the tab while the Unison Player is open in one of its pages, run in the top frame: the
 * title is the player's in the page's, and the favicon is the one composed by the background. The page's own icon
 * links are taken out meanwhile, also those it adds later, and its title changes are followed.
 */
export class TabLook {
  private icon: HTMLLinkElement | null = null
  /** The page's title, without the player's. */
  private title = ''
  private detached: DetachedLink[] = []
  private observer: MutationObserver | null = null

  apply(icon: string): void {
    if (this.icon) {
      this.icon.href = icon
      return
    }
    this.title = document.title
    const link = document.createElement('link')
    link.rel = 'icon'
    link.href = icon
    this.icon = link
    this.detachIcons()
    this.head().append(link)
    this.setTitle()
    this.observer = new MutationObserver(() => this.sync())
    // The head only: the rest of the page (the player among it) changes all the time.
    this.observer.observe(this.head(), { childList: true, subtree: true, characterData: true })
  }

  restore(): void {
    if (!this.icon)
      return
    this.observer?.disconnect()
    this.observer = null
    this.icon.remove()
    this.icon = null
    // Last first, so that each link's next sibling is back before it.
    for (const { link, parent, next } of this.detached.reverse()) {
      if (!parent.isConnected)
        continue
      parent.insertBefore(link, next?.parentNode === parent
        ? next
        : null)
    }
    this.detached = []
    if (document.title === playerTitle(this.title))
      document.title = this.title
  }

  /** After the page changed its head: its new title and icon links. */
  private sync(): void {
    if (!this.icon)
      return
    this.detachIcons()
    if (!this.icon.isConnected)
      this.head().append(this.icon)
    const title = document.title
    if (title !== playerTitle(this.title)) {
      // The page renamed itself (or put its own title back): that is its title now.
      if (!title.startsWith(PLAYER_TITLE_PREFIX))
        this.title = title
      this.setTitle()
    }
    // Changes of our own, which would come back here.
    this.observer?.takeRecords()
  }

  private setTitle(): void {
    document.title = playerTitle(this.title)
  }

  private detachIcons(): void {
    for (const link of document.querySelectorAll<HTMLLinkElement>(ICON_LINKS)) {
      if (link === this.icon || !link.parentNode)
        continue
      this.detached.push({ link, parent: link.parentNode, next: link.nextSibling })
      link.remove()
    }
  }

  private head(): HTMLElement {
    return document.head ?? document.documentElement
  }
}
