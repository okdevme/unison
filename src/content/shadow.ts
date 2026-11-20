/** Shadow root of `el`, closed ones included where the browser lets extensions see them (`chrome.dom`). */
function shadowOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot)
    return el.shadowRoot
  const dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } } })
    .chrome
    ?.dom
  try {
    return dom?.openOrClosedShadowRoot?.(el) ?? null
  }
  catch {
    return null
  }
}

/**
 * Elements matching `selector` in `root`, in the shadow roots inside it too: players draw parts of themselves in custom
 * elements of their own (Disney+'s captions).
 */
export function deepQueryAll<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  const found = [
    ...root.querySelectorAll<T>(selector),
  ]
  for (const el of root.querySelectorAll('*')) {
    const shadow = shadowOf(el)
    if (shadow)
      found.push(...deepQueryAll<T>(shadow, selector))
  }
  return found
}

export function deepQuery<T extends Element = HTMLElement>(root: ParentNode, selector: string): T | null {
  return root.querySelector<T>(selector) ?? deepQueryAll<T>(root, selector)[0] ?? null
}
