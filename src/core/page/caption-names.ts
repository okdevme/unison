/** Words naming caption parts: `player-timedtext`, `hive-subtitle-renderer`, `CaptionWindow`, `cue-box`. */
const CAPTION_WORD = /^(?:subtitles?|captions?|timedtext|cues?)$/i
/** "S10 E3", "S1, E1 · Pilot", "Season 2 Episode 4": a title's episode, not a caption. */
const EPISODE = /\bS\d+\s*(?:[,:.·-]\s*)?E\d+\b|\bseason\s+\d+\s*(?:[,:.·-]\s*)?episode\s+\d+\b/i

/**
 * A class name, id or test id naming captions as a word of its own. Title parts named alike (`subTitle`, `sub-title`)
 * are left out.
 */
export function namesCaptions(name: string): boolean {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^a-z0-9]+/i)
    .map(word => word.toLowerCase())
  // "cc" and "timed text" too: Paramount+'s `aa-player-skin-cc-renderer-container`, `timed-text-css-box`.
  return words.some((word, i) => CAPTION_WORD.test(word) || word === 'cc' || (word === 'timed' && words[i + 1] === 'text'))
}

/** Text a caption box doesn't show: a title's episode label. */
export function isEpisodeLabel(text: string): boolean {
  return EPISODE.test(text)
}
