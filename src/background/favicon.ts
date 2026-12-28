/** The page's favicon as a `data:` URL, for the tab's favicon to show it; null if there is none or it can't be read. */
export async function faviconData(url: string | undefined): Promise<string | null> {
  if (!url)
    return null
  if (url.startsWith('data:'))
    return url
  if (!/^https?:/.test(url))
    return null
  try {
    const response = await fetch(url)
    if (!response.ok)
      return null
    const blob = await response.blob()
    // Icons are often served without a type: the image decoder tells them apart anyway.
    const type = blob.type || 'image/x-icon'
    if (!type.startsWith('image/'))
      return null
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:${type};base64,${btoa(binary)}`
  }
  catch {
    return null
  }
}
