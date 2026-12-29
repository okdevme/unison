import { useMutationObserver } from '@vueuse/core'
import { ref } from 'vue'
import { useEmbed } from '@/player/embed'

/**
 * Whether a menu or popover is open. Menus render into the body and handle their keys (Escape, Space, typing) on the window,
 * after the player's shortcuts would: the shortcuts pause meanwhile.
 */
export function useMenuOpen() {
  const open = ref(false)
  // In a page, menus go into the player's portal, which the document doesn't see into.
  const root = useEmbed()?.portal ?? document.body
  const check = () => (open.value = !!root.querySelector('[data-reka-popper-content-wrapper] :is([role="menu"], [data-slot="popover-content"])'))
  useMutationObserver(root, check, { childList: true })
  return open
}
