import { describe, expect, it } from 'vitest'
import { composeIcon, pageTitle, playerTitle } from '@/core/page/tab-icon'

const UNISON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128"/></svg>'
const FAVICON = 'data:image/png;base64,iVBORw0KGgo="'

function decode(url: string): string {
  expect(url.startsWith('data:image/svg+xml,')).toBe(true)
  return decodeURIComponent(url.slice('data:image/svg+xml,'.length))
}

describe('tab title', () => {
  it('names the player in the page', () => {
    expect(playerTitle('Film')).toBe('Unison Player in Film')
  })

  it('gives the page title back from the player one, and leaves other titles', () => {
    expect(pageTitle(playerTitle('Film'))).toBe('Film')
    expect(pageTitle('Film')).toBe('Film')
    expect(pageTitle('')).toBe('')
  })
})

describe('composeIcon', () => {
  it('is Unison\'s icon alone without a favicon to show', () => {
    expect(decode(composeIcon(UNISON, null))).toBe(UNISON)
    // Images in an SVG used as an image only load from data: URLs.
    expect(decode(composeIcon(UNISON, 'https://example.com/favicon.ico'))).toBe(UNISON)
  })

  it('puts the favicon in the bottom right corner, over Unison\'s icon', () => {
    const svg = decode(composeIcon(UNISON, FAVICON))
    const images = [
      ...svg.matchAll(/<image href="([^"]*)"([^>]*)\/>/g),
    ]
    expect(images).toHaveLength(2)
    const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
    expect(decode(unescape(images[0][1]))).toBe(UNISON)
    expect(unescape(images[1][1])).toBe(FAVICON)
    const [x, y, width, height] = ['x', 'y', 'width', 'height']
      .map(name => Number(images[1][2].match(new RegExp(` ${name}="([\\d.]+)"`))![1]))
    expect(x + width / 2).toBeGreaterThan(64)
    expect(y + height / 2).toBeGreaterThan(64)
    expect(x + width).toBeLessThanOrEqual(128)
    expect(y + height).toBeLessThanOrEqual(128)
  })
})
