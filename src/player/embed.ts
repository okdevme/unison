import type { InjectionKey, Ref } from 'vue'
import { useEventListener, useFullscreen } from '@vueuse/core'
import { inject, ref } from 'vue'

/**
 * The Unison Player mounted in the page of a video (the page player, `src/page-player/`), rather than in a tab of its
 * own. The page keeps playing that video, and the player shows the element itself in its slot instead of a mirror of
 * its picture. This is how videos whose picture can't be read take part in a layout: protected (DRM) ones, and those
 * of other origins or browsers that can't capture.
 */
export interface Embed {
  /** The video the page shows itself. */
  participantId: string
  /** Size of its picture, 0 until known. */
  readonly size: Readonly<Ref<{ width: number, height: number }>>
  readonly subtitles: Readonly<Ref<string | null>>
  /** Move the video into `slot`, the tile showing it. */
  place: (slot: HTMLElement) => void
  /** The tile no longer shows the video: it goes back into its page, unless another tile took it since. */
  release: (slot: HTMLElement) => void
  /** Holds the player; shown full screen, and the target of the player's hotkeys. */
  root: HTMLElement
  /** Where menus, tooltips and dialogs go: inside the player, whose styles don't reach the page. */
  portal: HTMLElement
  /** Close the player: the video goes back into its page. */
  close: () => void
}

export const EMBED_KEY: InjectionKey<Embed> = Symbol('embed')

/** The page the player is mounted in, null in a player tab. */
export function useEmbed(): Embed | null {
  return inject(EMBED_KEY, null)
}

/**
 * Full screen of the player. In a page, the player's root goes full screen: the page around it stays as it is. Its
 * root is in a shadow root, which `document.fullscreenElement` doesn't look into.
 */
export function usePlayerFullscreen() {
  const embed = useEmbed()
  if (!embed)
    return useFullscreen()
  const root = embed.root
  const isFullscreen = ref(false)
  const update = () => (isFullscreen.value = (root.getRootNode() as ShadowRoot).fullscreenElement === root)
  useEventListener(document, 'fullscreenchange', update)
  update()
  return {
    isFullscreen,
    toggle: async () => {
      if (isFullscreen.value)
        await document.exitFullscreen().catch(() => {})
      else
        await root.requestFullscreen().catch(() => {})
    },
  }
}
