import { describe, expect, it } from 'vitest'
import { refinesUrl, urlKey } from '@/core/sync/url-key'

describe('urlKey', () => {
  it('reduces YouTube URLs to the video id', () => {
    expect(urlKey('https://www.youtube.com/watch?v=Py8pW0WdXeI&t=42s&list=x')).toBe('youtube:Py8pW0WdXeI')
    expect(urlKey('https://youtu.be/Py8pW0WdXeI?si=abc')).toBe('youtube:Py8pW0WdXeI')
    const key = 'youtube:dQw4w9WgXcQ'
    expect(urlKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL1')).toBe(key)
    expect(urlKey('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe(key)
    expect(urlKey('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(key)
    expect(urlKey('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(key)
    expect(urlKey('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe(key)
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

  it('keeps identifying parts of other URLs', () => {
    expect(urlKey('https://videos.example.org/item/view/123/s1e2?utm_source=x#player')).toBe('https://videos.example.org/item/view/123/s1e2')
    expect(urlKey('https://www.example.com/watch/?id=5&t=10')).toBe('https://example.com/watch?id=5')
    expect(urlKey('https://example.com/watch?id=5')).not.toBe(urlKey('https://example.com/watch?id=6'))
  })
})

describe('refinesUrl', () => {
  const refines = (a: string, b: string) => refinesUrl(urlKey(a), urlKey(b))

  it('knows an address its page completed', () => {
    expect(refines('https://archive.org/details/X', 'https://archive.org/details/X/file.avi')).toBe(true)
    expect(refines('https://archive.org/details/X/file.avi', 'https://archive.org/details/X')).toBe(true)
    expect(refines('https://a.com/video/12', 'https://a.com/video/12-some-title')).toBe(true)
    expect(refines('https://a.com/play?id=1', 'https://a.com/play?id=1&quality=hd')).toBe(true)
  })

  it('tells other videos and pages from it', () => {
    expect(refines('https://a.com/video/12', 'https://a.com/video/123')).toBe(false)
    expect(refines('https://a.com/video/12', 'https://a.com/video/13')).toBe(false)
    expect(refines('https://a.com/play?id=1', 'https://a.com/play?id=2')).toBe(false)
    expect(refines('https://a.com/', 'https://a.com/video/12')).toBe(false)
    expect(refines('https://a.com/video/12', 'https://b.com/video/12/x')).toBe(false)
    expect(refines('https://youtu.be/Py8pW0WdXeI', 'https://youtu.be/dQw4w9WgXcQ')).toBe(false)
  })
})
