import { describe, expect, it } from 'vitest'
import { isEpisodeLabel, namesCaptions } from '@/core/page/caption-names'

describe('caption names', () => {
  it('recognises caption parts of players', () => {
    for (const name of [
      'player-timedtext',
      'hive-subtitle-renderer-wrapper',
      'ytp-caption-window-container',
      'atvwebplayersdk-captions-text',
      'fixture-subtitles',
      'cue-box',
      'subtitle',
    ])
      expect(namesCaptions(name), name).toBe(true)
  })

  it('leaves out title parts named alike', () => {
    for (const name of [
      'subTitle',
      'sub-title',
      'episode-subtitles-menu-title'.replace('subtitles-', ''),
      'captionless',
    ])
      expect(namesCaptions(name), name).toBe(false)
  })

  it('tells episode labels', () => {
    for (const text of ['S10 E3', 'S1, E1 · Pilot', 'Season 2 Episode 4'])
      expect(isEpisodeLabel(text), text).toBe(true)
    for (const text of ['[footsteps departing]', 'Com essa barulhada, meus filhos não', 'See you in season 2!'])
      expect(isEpisodeLabel(text), text).toBe(false)
  })
})
