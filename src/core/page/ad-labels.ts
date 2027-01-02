/** Labels players show on ads, in their own element. "AD" in capitals is left out: it marks audio description. */
const AD_LABEL = /^(?:ads?|advert(?:isement)?|commercial|sponsored|werbung|anzeige|publicité|publicidad|anuncio|pubblicità|reklama|reklame|reclame|annons|mainos|reklam|реклама|広告|광고|广告)(?:\s*[\d:•·|(].*)?$/i
/** Words in class names, ids and test ids that name ad parts of a player. */
const AD_WORD = /^(?:ads?|advert\w*|commercials?|preroll|midroll|postroll)$/i
/** Words in such names saying that there is no ad: `ad-inactive` (arte.tv), `no-ads`. */
const NO_AD_WORD = /^(?:no|non|not|without|free|inactive|disabled|off|hidden|hide)$/i
/** Labels are short; longer texts are captions, titles or descriptions. */
export const MAX_LABEL = 40

/** "Ad", "Ad 1 of 2", "Ad · 0:15", "Sponsored": the label of an ad. */
export function isAdLabel(text: string): boolean {
  const label = text.trim()
  return !!label && label.length <= MAX_LABEL && label !== 'AD' && AD_LABEL.test(label)
}

/** Class names, an id or a test id naming an ad part: `ads-info-container`, `adBadge`, `ad_timer`. */
export function namesAd(names: string): boolean {
  return names.split(/\s+/).some((name) => {
    const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^a-z0-9]+/i)
    return words.some(word => AD_WORD.test(word)) && !words.some(word => NO_AD_WORD.test(word))
  })
}

/** What an ad part shows while an ad plays: its label, or a countdown (a short text with a figure). */
export function isAdText(text: string): boolean {
  const shown = text.trim()
  return !!shown && shown.length <= MAX_LABEL * 2 && (/\d/.test(shown) || isAdLabel(shown))
}
