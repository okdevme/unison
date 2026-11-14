/**
 * How a tab looks while the Unison Player is open in its page (embedded): its title says so, and its favicon is
 * Unison's with the page's own in the bottom right corner.
 */

export const PLAYER_TITLE_PREFIX = 'Unison Player in '

/** The tab's title while the player is open in a page titled `title`. */
export function playerTitle(title: string): string {
  return `${PLAYER_TITLE_PREFIX}${title}`
}

/** The page's own title, from a tab title that may be the player's. */
export function pageTitle(title: string): string {
  return title.startsWith(PLAYER_TITLE_PREFIX)
    ? title.slice(PLAYER_TITLE_PREFIX.length)
    : title
}

/** Size of the page's favicon in the composed icon, out of 128; it sits in the bottom right corner. */
const BADGE = 64
const BADGE_RADIUS = 14
/** Gap around the badge, in the backing that keeps it apart from Unison's icon. */
const BADGE_GAP = 6

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/**
 * The tab's favicon as a `data:` URL: `unisonSvg` (an SVG with a 128 × 128 view box) with `favicon`, a `data:` URL of
 * the page's favicon or null, in its bottom right corner. An SVG used as an image only shows images given as `data:`
 * URLs, which is why `favicon` must be one.
 */
export function composeIcon(unisonSvg: string, favicon: string | null): string {
  const base = `data:image/svg+xml,${encodeURIComponent(unisonSvg)}`
  if (!favicon?.startsWith('data:'))
    return base
  const at = 128 - BADGE - BADGE_GAP
  const backing = BADGE + BADGE_GAP * 2
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">'
    + `<image href="${escapeAttribute(base)}" width="128" height="128"/>`
    + `<rect x="${at - BADGE_GAP}" y="${at - BADGE_GAP}" width="${backing}" height="${backing}" `
    + `rx="${BADGE_RADIUS + BADGE_GAP}" fill="#18181b"/>`
    + `<image href="${escapeAttribute(favicon)}" x="${at}" y="${at}" width="${BADGE}" height="${BADGE}"/>`
    + '</svg>'
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
