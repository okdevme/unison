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
