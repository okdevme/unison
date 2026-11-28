import type { PlayerHotkey } from './hotkeys'
import { formatForDisplay, useAppHotkeys } from '@tanstack/vue-hotkeys'

/** Display label of a player shortcut, following the user's bindings. Call in setup. */
export function useShortcut() {
  const hotkeys = useAppHotkeys()
  return (id: PlayerHotkey): string => {
    const hotkey = hotkeys.value[id]?.hotkey
    return hotkey
      ? formatForDisplay(hotkey)
      : ''
  }
}
