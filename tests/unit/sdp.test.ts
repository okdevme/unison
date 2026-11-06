import { describe, expect, it } from 'vitest'
import { startFast } from '@/core/sdp'

const answer = [
  'v=0',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98',
  'a=rtpmap:96 VP8/90000',
  'a=rtcp-fb:96 nack',
  'a=rtpmap:97 rtx/90000',
  'a=fmtp:97 apt=96',
  'a=rtpmap:98 H264/90000',
  'a=fmtp:98 level-asymmetry-allowed=1;packetization-mode=1',
  '',
].join('\r\n')

describe('startFast', () => {
  it('adds start bitrates to every video codec and leaves the rest alone', () => {
    const lines = startFast(answer).split('\r\n')
    expect(lines).toContain('a=fmtp:96 x-google-start-bitrate=8000;x-google-min-bitrate=1000')
    expect(lines.indexOf('a=fmtp:96 x-google-start-bitrate=8000;x-google-min-bitrate=1000')).toBe(lines.indexOf('a=rtpmap:96 VP8/90000') + 1)
    expect(lines).toContain('a=fmtp:98 level-asymmetry-allowed=1;packetization-mode=1;x-google-start-bitrate=8000;x-google-min-bitrate=1000')
    expect(lines).toContain('a=fmtp:97 apt=96')
    expect(startFast(answer).endsWith('\r\n')).toBe(true)
  })
})
