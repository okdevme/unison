/** Caption containers of popular players. */
const KNOWN_CAPTIONS = [
  '.ytp-caption-window-container',
  '.vjs-text-track-display',
  '.plyr__captions',
  '.jw-captions',
  '.shaka-text-container',
  '.bmpui-ui-subtitle-overlay',
  '.fp-captions',
  '.dplayer-subtitle',
  '.art-subtitle',
].join(',')
/**
 * Players whose caption elements come and go with each line: the player is watched instead, and the text is that of
 * all its caption elements.
 */
const TRANSIENT_CAPTIONS = [
  // Prime Video
  { player: '.atvwebplayersdk-player-container', text: '.atvwebplayersdk-captions-text' },
]
const GENERIC_CAPTIONS = '[class*="subtitle" i], [class*="caption" i], [id*="subtitle" i]'
const CONTROLS = 'button, a, input, select, label, [role="button"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="dialog"], [role="listbox"]'
/** How far up from the video a player's caption container is looked for. */
const MAX_DEPTH = 6
const SEARCH_MS = 2000

function showingTrack(video: HTMLVideoElement): TextTrack | null {
  for (const track of video.textTracks) {
    if (track.mode === 'showing' && (track.kind === 'subtitles' || track.kind === 'captions'))
      return track
  }
  return null
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: '\'',
  nbsp: ' ',
  lrm: '',
  rlm: '',
}

function cueText(cue: TextTrackCue): string {
  const raw = (cue as TextTrackCue & { text?: string }).text ?? ''
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&(\w+);/g, (match, name: string) => ENTITIES[name] ?? match)
}

function clean(text: string): string | null {
  const lines = text.split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  return lines.length
    ? lines.join('\n')
    : null
}

/** Rendered, and not part of the controls. Leaves out `<track id="...subtitles-1">` elements and closed menus. */
function looksLikeCaptions(el: HTMLElement): boolean {
  return el.getClientRects().length > 0 && !el.closest(CONTROLS) && !el.querySelector(CONTROLS)
}

interface Captions {
  element: HTMLElement
  /** Selector of the caption elements inside `element`, whose text is read; the element's own text otherwise. */
  text?: string
}

/**
 * Caption element of the player around `video`: known players first, then elements named like captions. `place` is the
 * element where the video belongs, if it was moved out of its page (page player); the search starts there.
 */
function findCaptions(video: HTMLVideoElement, place: Element | null): Captions | null {
  const rect = (place ?? video).getBoundingClientRect()
  const area = Math.max(1, rect.width * rect.height)
  let container = place ?? video.parentElement
  for (let depth = 0; container && depth < MAX_DEPTH; depth++, container = container.parentElement) {
    const r = container.getBoundingClientRect()
    // Past the player: page content around it may contain unrelated "captions".
    if (r.width * r.height > area * 2.5)
      break
    for (const { player, text } of TRANSIENT_CAPTIONS) {
      const element = container.querySelector<HTMLElement>(player)
      if (element)
        return { element, text }
    }
    const known = container.querySelector<HTMLElement>(KNOWN_CAPTIONS)
    if (known)
      return { element: known }
    for (const el of container.querySelectorAll<HTMLElement>(GENERIC_CAPTIONS)) {
      if (looksLikeCaptions(el))
        return { element: el }
    }
  }
  return null
}

/**
 * Subtitles currently shown for a video, from its showing text track or else from the caption element of its
 * player. Reports text changes, null while nothing is shown.
 */
export class SubtitleReader {
  private text: string | null = null
  private track: TextTrack | null = null
  private captions: Captions | null = null
  private searchedAt = 0
  private readonly abort = new AbortController()
  private trackAbort = new AbortController()
  private readonly timer: ReturnType<typeof setInterval>
  private observer: MutationObserver | null = null

  /**
   * `place` gives the element where the video belongs when it was moved out of its page (page player): its player's
   * captions are looked for there.
   */
  constructor(
    private readonly video: HTMLVideoElement,
    private readonly onChange: (text: string | null) => void,
    private readonly place: () => Element | null = () => null,
  ) {
    const signal = this.abort.signal
    const update = () => this.update()
    video.textTracks.addEventListener('change', update, { signal })
    video.textTracks.addEventListener('addtrack', update, { signal })
    video.textTracks.addEventListener('removetrack', update, { signal })
    video.addEventListener('timeupdate', update, { signal })
    this.timer = setInterval(update, 1000)
    this.update()
  }

  dispose(): void {
    this.abort.abort()
    this.trackAbort.abort()
    this.observer?.disconnect()
    clearInterval(this.timer)
  }

  private update(): void {
    const track = showingTrack(this.video)
    if (track !== this.track) {
      this.track = track
      this.trackAbort.abort()
      this.trackAbort = new AbortController()
      track?.addEventListener('cuechange', () => this.update(), { signal: this.trackAbort.signal })
    }
    this.emit(track
      ? this.trackText(track)
      : this.elementText())
  }

  private trackText(track: TextTrack): string | null {
    const cues = track.activeCues
    if (!cues?.length)
      return null
    return clean([...cues].map(cueText).join('\n'))
  }

  private elementText(): string | null {
    if (!this.captions?.element.isConnected) {
      const now = Date.now()
      if (now - this.searchedAt < SEARCH_MS)
        return null
      this.searchedAt = now
      this.observe(findCaptions(this.video, this.place()))
    }
    if (!this.captions)
      return null
    const { element, text } = this.captions
    // eslint-disable-next-line unicorn/prefer-dom-node-text-content -- the rendered text: hidden parts left out, lines kept
    const read = (el: HTMLElement) => el.innerText
    return clean(text
      ? [
          ...element.querySelectorAll<HTMLElement>(text),
        ].map(read).join('\n')
      : read(element))
  }

  private observe(captions: Captions | null): void {
    this.observer?.disconnect()
    this.captions = captions
    if (!captions)
      return
    this.observer = new MutationObserver(() => this.update())
    this.observer.observe(captions.element, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    })
  }

  private emit(text: string | null): void {
    if (text === this.text)
      return
    this.text = text
    this.onChange(text)
  }
}
