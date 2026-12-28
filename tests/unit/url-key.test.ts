import { describe, expect, it } from 'vitest'
import { urlKey } from '@/core/sync/url-key'

describe('urlKey', () => {
  it('reduces YouTube urls to the video id', () => {
    expect(urlKey('https://www.youtube.com/watch?v=Py8pW0WdXeI&t=42s&list=x')).toBe('youtube:Py8pW0WdXeI')
    expect(urlKey('https://youtu.be/Py8pW0WdXeI?si=abc')).toBe('youtube:Py8pW0WdXeI')
  })

  it('leaves out where a streaming service title was picked from', () => {
    expect(urlKey('https://www.netflix.com/watch/81011359?trackId=254743534&tctx=0%2C1%2Cabc'))
      .toBe('https://netflix.com/watch/81011359')
    expect(urlKey('https://www.primevideo.com/region/fe/detail/0NAK6UE1K7JXYEBYPGK9GNKQYB?autoplay=1&t=0'))
      .toBe(urlKey('https://www.primevideo.com/region/fe/detail/0NAK6UE1K7JXYEBYPGK9GNKQYB?ref_=atv_plr_detail_play'))
    expect(urlKey('https://www.primevideo.com/detail/0J35D20PPSSNACER7Z6BEAHQFW?jic=8%7CEgNhbGw%3D&ref_=atv_hm_hom_c'))
      .toBe('https://primevideo.com/detail/0J35D20PPSSNACER7Z6BEAHQFW')
  })

  it('keeps query parameters that identify the video', () => {
    expect(urlKey('https://example.com/play?id=7&utm_source=x')).toBe('https://example.com/play?id=7')
    expect(urlKey('https://example.com/play?id=7')).not.toBe(urlKey('https://example.com/play?id=8'))
  })

  it('tells episodes apart by their path', () => {
    expect(urlKey('https://www.netflix.com/watch/81011359')).not.toBe(urlKey('https://www.netflix.com/watch/81011360'))
  })
})
