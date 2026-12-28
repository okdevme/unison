import type { Component } from 'vue'
import { createApp, defineAsyncComponent, h } from 'vue'
import ServicePills from './components/ServicePills.vue'
import Gallery from './Gallery.vue'
import { scenes } from './scenes'
import './style.css'

const params = new URLSearchParams(location.search)
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')
// `?transparent`: no page background, for PNGs with an alpha channel.
document.documentElement.classList.toggle('transparent', params.has('transparent'))

const components = import.meta.glob<Component>('./scenes/*.vue', { import: 'default' })
const scene = scenes.find(s => s.id === params.get('scene'))

/** The page to show: a scene, the service pills alone (`?pills`, for `--pills` renders) or the gallery. */
function root(): Component {
  if (params.has('pills')) {
    return () => h('div', { id: 'stage', class: 'text-foreground inline-block p-4 text-base' }, [
      h(ServicePills),
    ])
  }
  if (!scene)
    return Gallery
  return () => h('div', {
    'id': 'stage',
    'data-stage': '',
    'class': 'relative overflow-hidden',
    'style': { width: `${scene.width}px`, height: `${scene.height}px` },
  }, [
    h(defineAsyncComponent(components[`./scenes/${scene.component}.vue`])),
  ])
}

createApp(root()).mount('#app')
