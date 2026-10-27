/** Format seconds as [-][h:]mm:ss[.mmm]. */
export function formatTime(seconds: number | null | undefined, opts: { millis?: boolean } = {}): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds))
    return '--:--'
  const sign = seconds < 0
    ? '-'
    : ''
  const totalMs = Math.round(Math.abs(seconds) * 1000)
  const ms = totalMs % 1000
  const total = Math.floor(totalMs / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h
    ? String(m).padStart(2, '0')
    : String(m)
  const base = `${h
    ? `${h}:`
    : ''}${mm}:${String(s).padStart(2, '0')}`
  return sign + base + (opts.millis
    ? `.${String(ms).padStart(3, '0')}`
    : '')
}

/**
 * Parse user input as seconds. Accepts "83.5", "1:23.5", "1:02:03", with optional leading "-" or "+".
 * Returns null for invalid input.
 */
export function parseTime(input: string): number | null {
  const text = input.trim().replace(',', '.')
  const match = text.match(/^([+-])?\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?|\.\d+)$/)
  if (!match)
    return null
  const [, sign, body] = match
  const parts = body.split(':')
  const last = Number(parts.pop())
  if (parts.some((p, i) => i > 0 && Number(p) >= 60) || (parts.length && last >= 60))
    return null
  let seconds = last
  let multiplier = 60
  for (const part of parts.reverse()) {
    seconds += Number(part) * multiplier
    multiplier *= 60
  }
  return sign === '-'
    ? -seconds
    : seconds
}
