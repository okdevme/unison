import type { Plugin } from 'vite'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const mock = (name: string) => fileURLToPath(new URL(`./mocks/${name}.ts`, import.meta.url))

/**
 * The Unison Player runs here without an extension: the browser API, the mirrors of the tabs and the pictures they
 * draw are replaced by the stand-ins in `mocks/`.
 */
function mocks(): Plugin {
  const players = new Map([
    [
      `${src}player/pictures/mirror.ts`,
      mock('mirror'),
    ],
    [
      `${src}player/pictures/picture.ts`,
      mock('picture'),
    ],
  ])
  return {
    name: 'promo-mocks',
    enforce: 'pre',
    async resolveId(id, importer, options) {
      if (id === 'wxt/browser' && importer !== mock('browser'))
        return mock('browser')
      // Vite has already turned `@/` into the path of `src/`.
      if (!id.startsWith('.') && !id.startsWith(src))
        return null
      const resolved = await this.resolve(id, importer, { ...options, skipSelf: true })
      return (resolved && players.get(resolved.id)) ?? null
    },
  }
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [
    mocks(),
    vue(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../src', import.meta.url)),
    },
  },
  server: { port: 4518 },
})
