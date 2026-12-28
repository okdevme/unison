type OpenOrClosed = (el: Element) => ShadowRoot | null

/** Elements other than custom ones that can have a shadow root (`attachShadow`). */
const HOSTS = new Set([
  'article',
  'aside',
  'blockquote',
  'body',
  'div',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'main',
  'nav',
  'p',
  'section',
  'span',
])
const XHTML = 'http://www.w3.org/1999/xhtml'

/**
 * Shadow roots of elements, closed ones included where the browser lets extensions see them (`chrome.dom`). Each
 * element is asked once: `chrome.dom` takes microseconds a call (2 in Chrome, 5 in Edge, more for elements that can't
 * have one, as it throws for them), and the caption search looks through the same elements many times, a whole
 * player's worth every 2 s while it finds none (YouTube with captions off). That held up YouTube's page for 60 ms in
 * Chrome and 120 to 220 ms in Edge, and the mirror, which picks up frames on that page's thread, skipped them.
 * Elements that get a shadow root later are seen by the next instance.
 */
export class Shadows {
  private readonly roots = new Map<Element, ShadowRoot | null>()
  private readonly dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: OpenOrClosed } } }).chrome?.dom

  of(el: Element): ShadowRoot | null {
    if (el.shadowRoot)
      return el.shadowRoot
    if (!this.dom?.openOrClosedShadowRoot || el.namespaceURI !== XHTML
      || (!el.localName.includes('-') && !HOSTS.has(el.localName))) {
      return null
    }
    let root = this.roots.get(el)
    if (root === undefined) {
      try {
        root = this.dom.openOrClosedShadowRoot(el) ?? null
      }
      catch {
        root = null
      }
      this.roots.set(el, root)
    }
    return root
  }

  /**
   * Elements matching `selector` in `root`, in the shadow roots inside it too: players draw parts of themselves in
   * custom elements of their own (Disney+'s captions).
   */
  queryAll<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
    const found = [
      ...root.querySelectorAll<T>(selector),
    ]
    for (const el of root.querySelectorAll('*')) {
      const shadow = this.of(el)
      if (shadow)
        found.push(...this.queryAll<T>(shadow, selector))
    }
    return found
  }

  query<T extends Element = HTMLElement>(root: ParentNode, selector: string): T | null {
    return root.querySelector<T>(selector) ?? this.queryAll<T>(root, selector)[0] ?? null
  }
}

/** `Shadows.queryAll` for a single search. */
export function deepQueryAll<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  return new Shadows().queryAll<T>(root, selector)
}
