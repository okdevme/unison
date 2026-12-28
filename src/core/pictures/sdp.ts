const VIDEO_CODEC = /^a=rtpmap:(\d+) (?:VP8|VP9|H264|H265|AV1)\/90000/i
/** kbit/s. The connection is local: no reason to probe from a low start or to back off far. */
const BITRATES = 'x-google-start-bitrate=50000;x-google-min-bitrate=10000;x-google-max-bitrate=150000'

/**
 * Let a local WebRTC video run at a high bitrate from the start. Chrome otherwise starts at a few hundred kbit/s,
 * picks a matching low resolution and climbs back for a long while. Applied to the description the sender receives;
 * other browsers ignore the parameters.
 */
export function highBitrate(sdp: string): string {
  const lines = sdp.split('\r\n')
  const video = new Set(lines.flatMap(line => VIDEO_CODEC.exec(line)?.[1] ?? []))
  const withParams = new Set(lines.flatMap(line => /^a=fmtp:(\d+) /.exec(line)?.[1] ?? []))
  return lines.flatMap((line) => {
    const fmtp = /^a=fmtp:(\d+) /.exec(line)
    if (fmtp && video.has(fmtp[1]))
      return [`${line};${BITRATES}`]
    const rtpmap = VIDEO_CODEC.exec(line)
    if (rtpmap && !withParams.has(rtpmap[1]))
      return [line, `a=fmtp:${rtpmap[1]} ${BITRATES}`]
    return [line]
  }).join('\r\n')
}
