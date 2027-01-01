const YOUTUBE_HOSTS = /(?:^|\.)(?:youtube\.com|youtube-nocookie\.com)$/

/** Query parameters that never identify the video itself. */
const VOLATILE_PARAMS = new Set([
  't',
  'start',
  'time',
  'time_continue',
  'si',
  'feature',
  'pp',
  'ab_channel',
  'list',
  'index',
  'fbclid',
  'gclid',
  'msclkid',
  'ref',
  'ref_',
  'from',
  'source',
  'autoplay',
  // Netflix: where the title was picked from.
  'trackid',
  'tctx',
  // Prime Video
  'jic',
])

function youtubeId(url: URL): string | null {
  const host = url.hostname
  if (host === 'youtu.be')
    return url.pathname.slice(1).split('/')[0] || null
  if (!YOUTUBE_HOSTS.test(host))
    return null
  const v = url.searchParams.get('v')
  if (v)
    return v
  const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/)
  return match ? match[1] : null
}

/**
 * Stable key identifying "the same video" across reloads, derived from the tab URL.
 * YouTube URLs reduce to the video id; other URLs keep origin, path and identifying query params.
 */
export function urlKey(raw: string | undefined): string {
  if (!raw)
    return ''
  let url: URL
  try {
    url = new URL(raw)
  }
  catch {
    return raw
  }
  const yt = youtubeId(url)
  if (yt)
    return `youtube:${yt}`

  const params = [
    ...url.searchParams.entries(),
  ]
    .filter(([key]) => !VOLATILE_PARAMS.has(key.toLowerCase()) && !key.toLowerCase().startsWith('utm_'))
    .sort(([a], [b]) => a.localeCompare(b))
  const query = params.length
    ? `?${new URLSearchParams(params).toString()}`
    : ''
  const path = url.pathname.replace(/\/+$/, '') || '/'
  return `${url.protocol}//${url.host.replace(/^www\./, '')}${path}${query}`
}

/**
 * Whether two keys are likely addresses of one video, which its page completed (`…/details/x`, `…/details/x/file.avi`):
 * the path of one goes on where the other's ends, and parameters they both have are equal.
 */
export function refinesUrl(a: string, b: string): boolean {
  const [x, y] = [a, b].map(key => URL.canParse(key)
    ? new URL(key)
    : null)
  if (!x || !y || x.origin !== y.origin || x.origin === 'null')
    return false
  const [short, long] = [x.pathname, y.pathname].sort((p, q) => p.length - q.length)
  if (short === '/' || !long.startsWith(short) || /^[a-z0-9]/i.test(long.slice(short.length)))
    return false
  return [...x.searchParams].every(([name, value]) => (y.searchParams.get(name) ?? value) === value)
}
