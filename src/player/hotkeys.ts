import { defineAppHotkeys } from '@tanstack/vue-hotkeys'

/** Every Unison Player shortcut. Playback keys follow YouTube. */
export const playerHotkeys = defineAppHotkeys({
  'playback.toggle': {
    hotkey: 'K',
    meta: { name: 'Play / pause', group: 'Playback' },
  },
  'playback.toggleSpace': {
    hotkey: 'Space',
    meta: { name: 'Play / pause', group: 'Playback' },
  },
  'playback.back10': {
    hotkey: 'J',
    meta: { name: 'Back 10 seconds', group: 'Playback' },
  },
  'playback.forward10': {
    hotkey: 'L',
    meta: { name: 'Forward 10 seconds', group: 'Playback' },
  },
  'playback.back5': {
    hotkey: 'ArrowLeft',
    meta: { name: 'Back 5 seconds', group: 'Playback' },
  },
  'playback.forward5': {
    hotkey: 'ArrowRight',
    meta: { name: 'Forward 5 seconds', group: 'Playback' },
  },
  'playback.previousFrame': {
    hotkey: ',',
    meta: { name: 'Previous frame (while paused)', group: 'Playback' },
  },
  'playback.nextFrame': {
    hotkey: '.',
    meta: { name: 'Next frame (while paused)', group: 'Playback' },
  },
  'playback.slower': {
    hotkey: '<',
    meta: { name: 'Decrease speed', group: 'Playback' },
  },
  'playback.faster': {
    hotkey: '>',
    meta: { name: 'Increase speed', group: 'Playback' },
  },
  'playback.start': {
    hotkey: 'Home',
    meta: { name: 'Go to the start', group: 'Playback' },
  },
  'playback.end': {
    hotkey: 'End',
    meta: { name: 'Go to the end', group: 'Playback' },
  },
  'playback.seek0': {
    hotkey: '0',
    meta: { name: 'Go to 0%', group: 'Playback' },
  },
  'playback.seek1': {
    hotkey: '1',
    meta: { name: 'Go to 10%', group: 'Playback' },
  },
  'playback.seek2': {
    hotkey: '2',
    meta: { name: 'Go to 20%', group: 'Playback' },
  },
  'playback.seek3': {
    hotkey: '3',
    meta: { name: 'Go to 30%', group: 'Playback' },
  },
  'playback.seek4': {
    hotkey: '4',
    meta: { name: 'Go to 40%', group: 'Playback' },
  },
  'playback.seek5': {
    hotkey: '5',
    meta: { name: 'Go to 50%', group: 'Playback' },
  },
  'playback.seek6': {
    hotkey: '6',
    meta: { name: 'Go to 60%', group: 'Playback' },
  },
  'playback.seek7': {
    hotkey: '7',
    meta: { name: 'Go to 70%', group: 'Playback' },
  },
  'playback.seek8': {
    hotkey: '8',
    meta: { name: 'Go to 80%', group: 'Playback' },
  },
  'playback.seek9': {
    hotkey: '9',
    meta: { name: 'Go to 90%', group: 'Playback' },
  },
  'view.fullscreen': {
    hotkey: 'F',
    meta: { name: 'Full screen', group: 'View' },
    options: { requireReset: true },
  },
  'view.subtitles': {
    hotkey: 'C',
    meta: { name: 'Subtitles', group: 'View' },
    options: { requireReset: true },
  },
  // Only in a page (embedded player), after full screen and edit mode had theirs.
  'view.close': {
    hotkey: 'Escape',
    meta: { name: 'Close the player', group: 'View' },
  },
  'view.shortcuts': {
    hotkey: '?',
    meta: { name: 'Keyboard shortcuts', group: 'View' },
  },
  'layout.auto': {
    hotkey: 'A',
    meta: { name: 'Auto layout', group: 'Layouts' },
    options: { requireReset: true },
  },
  'layout.edit': {
    hotkey: 'E',
    meta: { name: 'Edit layouts', group: 'Layouts' },
    options: { requireReset: true },
  },
  // Text fields keep their own undo.
  'layout.undo': {
    hotkey: 'Mod+Z',
    meta: { name: 'Undo', group: 'Layouts' },
    options: { ignoreInputs: true },
  },
  'layout.redo': {
    hotkey: 'Mod+Shift+Z',
    meta: { name: 'Redo', group: 'Layouts' },
    options: { ignoreInputs: true },
  },
  'layout.redoAlt': {
    hotkey: 'Mod+Y',
    meta: { name: 'Redo', group: 'Layouts' },
    options: { ignoreInputs: true },
  },
  'layout.save': {
    hotkey: 'Mod+S',
    meta: { name: 'Save layout', group: 'Layouts' },
  },
  'layout.saveAs': {
    hotkey: 'Mod+Shift+S',
    meta: { name: 'Save layout as…', group: 'Layouts' },
  },
})

export type PlayerHotkey = keyof typeof playerHotkeys

declare module '@tanstack/vue-hotkeys' {
  interface Register {
    appHotkeys: typeof playerHotkeys
  }
}
