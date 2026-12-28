import { describe, expect, it } from 'vitest'
import { copyName, untitledName } from '@/core/layout/names'

describe('names', () => {
  it('numbers untitled layouts and copies', () => {
    expect(untitledName([])).toBe('Untitled')
    expect(untitledName(['Untitled', 'Untitled 2'])).toBe('Untitled 3')
    expect(copyName('PiP', ['PiP', 'PiP copy'])).toBe('PiP copy 2')
  })
})
