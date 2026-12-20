import type { Component } from 'vue'
import { createApp, defineAsyncComponent, h } from 'vue'
import Gallery from './Gallery.vue'
import { scenes } from './scenes'
import './style.css'

const params = new URLSearchParams(location.search)
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')
// `?transparent`: no page background, for PNGs with an alpha channel.
document.documentElement.classList.toggle('transparent', params.has('transparent'))

const components = import.meta.glob<Component>('./scenes/*.vue', { import: 'default' })
const scene = scenes.find(s => s.id === params.get('scene'))

const root = scene
  ? () => h('div', {
      'id': 'stage',
      'data-stage': '',
      'class': 'relative overflow-hidden',
      'style': { width: `${scene.width}px`, height: `${scene.height}px` },
    }, [
      h(defineAsyncComponent(components[`./scenes/${scene.component}.vue`])),
    ])
  : Gallery

createApp(root).mount('#app')
