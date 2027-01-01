import { describe, expect, it } from 'vitest'
import { isAdLabel, isAdText, namesAd } from '@/core/page/ad-labels'

describe('ad labels', () => {
  it('recognises the labels players show on ads', () => {
    for (const label of [
      'Ad',
      'Ads',
      'Ad 1 of 2',
      'Ad · 0:15',
      'Ad (0:30)',
      'Sponsored',
      'Werbung',
      'Реклама',
      '  Advertisement  ',
    ])
      expect(isAdLabel(label), label).toBe(true)
  })

  it('leaves other texts alone', () => {
    for (const text of [
      'AD',
      'Add to list',
      'Adventure',
      'Audio description',
      'Ad astra per aspera, a long subtitle line',
      'Loading',
      '',
    ])
      expect(isAdLabel(text), text).toBe(false)
  })

  it('finds ad words in class names, ids and test ids', () => {
    for (const name of [
      'ads-info-container',
      'atvwebplayersdk-ad-timer',
      'adBadge',
      'AdBreakIndicator',
      'ad_countdown',
      'ytp-ad-preview',
      'midroll-marker',
    ])
      expect(namesAd(name), name).toBe(true)
  })

  it('does not take words that merely contain "ad" for ads', () => {
    for (const name of [
      'header',
      'loading-spinner',
      'shadow-root',
      'thumbnail-badge',
      'gradient',
      'download',
      'adaptive-player',
      'player-add',
    ])
      expect(namesAd(name), name).toBe(false)
  })

  it('does not take a player\'s state without ads for an ad', () => {
    for (const name of [
      'avp-player avp-ad-inactive avp-paused',
      'no-ads',
      'ads-disabled',
      'playerNoAd',
    ])
      expect(namesAd(name), name).toBe(false)
    expect(namesAd('no-ads ad-container')).toBe(true)
  })

  it('takes a countdown or a label for what an ad part shows', () => {
    expect(isAdText('Ad1 of 2● 32')).toBe(true)
    expect(isAdText('0:15')).toBe(true)
    expect(isAdText('Ad')).toBe(true)
    expect(isAdText('')).toBe(false)
    expect(isAdText('Skip')).toBe(false)
  })
})
