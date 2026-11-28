import { describe, expect, it } from 'vitest'
import { shadowStyles } from '@/page-player/styles'

describe('shadowStyles', () => {
  it('applies root rules to the shadow host', () => {
    expect(shadowStyles(':root{--a:1}:root,:host{--b:2}')).toBe(':host{--a:1}:host,:host{--b:2}')
  })

  it('turns rem into px of the given root size', () => {
    expect(shadowStyles('.a{padding:.25rem 1rem;width:calc(var(--spacing)*2.5rem)}'))
      .toBe('.a{padding:4px 16px;width:calc(var(--spacing)*40px)}')
    expect(shadowStyles('.a{margin:2rem}', 10)).toBe('.a{margin:20px}')
  })

  it('leaves names containing rem alone', () => {
    expect(shadowStyles('.x2rem{--gap-2rem:1rem}')).toBe('.x2rem{--gap-2rem:16px}')
  })

  it('declares initial values of registered properties on every element, below every other layer', () => {
    const css = '@property --tw-x{syntax:"*";inherits:false;initial-value:0}'
      + '@property --tw-y{syntax:"*";inherits:false}'
      + '@property --tw-z{syntax:"*";inherits:true;initial-value:solid}'
      + '@layer utilities{.a{--tw-x:5px;translate:var(--tw-x)}}'
    expect(shadowStyles(css)).toBe(
      '@layer unison-properties{*,::before,::after,::backdrop{--tw-x:0}}\n@layer utilities{.a{--tw-x:5px;translate:var(--tw-x)}}',
    )
  })

  it('gives unitless zeros the unit of their syntax, which plain declarations need', () => {
    const css = '@property --tw-ring-offset-width{syntax:"<length>";inherits:false;initial-value:0}'
      + '@property --a{syntax:"<angle>";inherits:false;initial-value:0}'
      + '@property --b{syntax:"<percentage>";inherits:false;initial-value:100%}'
      + '@property --c{syntax:"*";inherits:false;initial-value:0}'
    expect(shadowStyles(css)).toBe('@layer unison-properties{*,::before,::after,::backdrop{--tw-ring-offset-width:0px;--a:0deg;--b:100%;--c:0}}\n')
  })
})
