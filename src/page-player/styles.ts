/**
 * Adapts the player's stylesheet (Tailwind) to a shadow root in someone else's page:
 *
 * - `:root` rules apply to the shadow host instead (`:host`);
 * - `rem` sizes become `px`, since `rem` follows the font size of the page's root element, which any page may change;
 * - `@property` rules, which Chrome ignores in shadow roots, become plain declarations of their initial values on every
 *   element, as Tailwind itself does for browsers without `@property`. Properties that inherit are left out: setting
 *   them everywhere would stop the inheritance. They go in a cascade layer declared before all others, so the lowest:
 *   unlayered, they would win over every utility (`@layer utilities`) that sets these properties. A unitless zero gets
 *   the unit of its syntax: registered as `<length>`, `0` is a length, but plain it is a number, and `calc(1px + 0)`
 *   (Tailwind's rings) is invalid then.
 */
/** Units of registered syntaxes whose zero can't go without one in a plain declaration. */
const ZERO_UNITS: Record<string, string> = {
  '<length>': 'px',
  '<length-percentage>': 'px',
  '<percentage>': '%',
  '<angle>': 'deg',
  '<time>': 's',
}

export function shadowStyles(css: string, rootFontSize = 16): string {
  const defaults: string[] = []
  const rules = css
    .replace(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g, (_, name: string, block: string) => {
      let initial = /initial-value\s*:\s*([^;]+)/.exec(block)?.[1]?.trim()
      const syntax = /syntax\s*:\s*["']([^"']*)["']/.exec(block)?.[1]?.trim() ?? ''
      const inherits = /inherits\s*:\s*true/.test(block)
      if (initial !== undefined && /^[+-]?(?:0+(?:\.0+)?|\.0+)$/.test(initial) && ZERO_UNITS[syntax])
        initial = `0${ZERO_UNITS[syntax]}`
      if (initial !== undefined && !inherits)
        defaults.push(`${name}:${initial}`)
      return ''
    })
    .replace(/:root\b/g, ':host')
    .replace(/(?<![\w-])(\d+(?:\.\d+)?|\.\d+)rem\b/g, (_, n: string) => `${Number(n) * rootFontSize}px`)
  return defaults.length
    ? `@layer unison-properties{*,::before,::after,::backdrop{${defaults.join(';')}}}\n${rules}`
    : rules
}
