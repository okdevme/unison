/** The real Unison Player on mocks (`promo/mocks/`), shown in an iframe by the scenes. Always dark, like the player. */
import { createApp } from 'vue'
import PlayerApp from '@/player/PlayerApp.vue'
import { setup } from './mocks/browser'
import { inPlayer, playerStorage } from './states'
import './style.css'

setup({ state: inPlayer, storage: playerStorage })

// The same picture in every render: the playhead stands still where the state puts it.
const now = performance.now()
performance.now = () => now

// The player hides its controls once the pointer rests: keep it moving.
setInterval(() => window.dispatchEvent(new MouseEvent('mousemove')), 500)

// The video menu would take most of the control bar of a player this small.
document.head.append(Object.assign(document.createElement('style'), {
  textContent: 'span:has(> [aria-label="Videos"]) { display: none }',
}))

createApp(PlayerApp).mount('#app')

// Ready once every picture is shown.
function ready() {
  const pictures = [
    ...document.querySelectorAll('img'),
  ].filter(img => img.closest('.bg-black'))
  if (pictures.length >= inPlayer.participants.length && pictures.every(img => img.complete))
    document.documentElement.dataset.ready = ''
  else
    requestAnimationFrame(ready)
}
requestAnimationFrame(ready)
