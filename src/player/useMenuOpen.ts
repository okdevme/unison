import { useMutationObserver } from '@vueuse/core'
import { ref } from 'vue'

/**
 * Whether a menu or popover is open. Menus render into the body and handle their keys (Escape, Space, typing) on the window,
 * after the player's shortcuts would: the shortcuts pause meanwhile.
 */
export function useMenuOpen() {
  const open = ref(false)
  const check = () => (open.value = !!document.querySelector('[data-reka-popper-content-wrapper] :is([role="menu"], [data-slot="popover-content"])'))
  useMutationObserver(document.body, check, { childList: true })
  return open
}
