/**
 * Detects playback of something other than the bound content (ads, pre-rolls).
 * Generic rule: the element suddenly reports a clearly shorter duration (an ad loaded into the same element).
 * Longer durations are not suspicious: some players grow the duration while streaming.
 * Site hints cover players that show ads in the same element with a similar duration.
 */
export function isInterrupted(video: HTMLVideoElement, expectedDuration: number): boolean {
  if (siteSaysAd(video))
    return true
  const duration = video.duration
  if (expectedDuration > 0 && Number.isFinite(duration) && duration > 0) {
    return expectedDuration - duration > Math.max(3, expectedDuration * 0.02)
  }
  return false
}

function siteSaysAd(video: HTMLVideoElement): boolean {
  const host = location.hostname
  if (/(?:^|\.)youtube(?:-nocookie)?\.com$/.test(host)) {
    return !!video.closest('.html5-video-player')?.classList.contains('ad-showing')
  }
  return false
}
