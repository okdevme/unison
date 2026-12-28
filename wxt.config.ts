import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue', '@wxt-dev/auto-icons'],
  autoIcons: {
    baseIconPath: 'assets/icon.svg',
    sizes: [128, 96, 48, 32, 16],
  },
  vite: () => ({
    plugins: [
      tailwindcss(),
    ],
  }),
  manifest: ({ browser }) => ({
    name: 'Unison',
    description: 'Sync playback of videos across browser tabs',
    permissions: [
      'storage',
      'tabs',
      'scripting',
      ...(browser === 'firefox'
        ? []
        : ['sidePanel']),
    ],
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Unison' },
    ...(browser === 'firefox'
      ? {
          web_accessible_resources: ['relay.html', 'frames.html'],
          browser_specific_settings: {
            gecko: {
              id: 'unison@extension',
              strict_min_version: '115.0',
              data_collection_permissions: {
                required: ['none'],
              },
            },
          },
        }
      : {
          // Under an id that changes each session, so that pages can't tell the extension is installed.
          web_accessible_resources: [
            {
              resources: ['relay.html', 'frames.html'],
              matches: ['<all_urls>'],
              use_dynamic_url: true,
            },
          ],
        }),
  }),
})
