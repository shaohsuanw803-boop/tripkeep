import { defineConfig, loadEnv, type ViteDevServer, type PreviewServer } from 'vite'
import { gateway } from './server/gateway.ts'
import { windowsVictoriaStore } from './server/victoriaStore.ts'
import { createVictoria } from './server/victoria.ts'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

function localBridge(server: ViteDevServer | PreviewServer) {
  const c = server.config
  // Fixture builds opt out. Keys never enter define, the PWA cache, or client source.
  const env = c.inlineConfig.envDir === false ? {} : loadEnv(c.mode, c.envDir, 'TRIPKEEP_')
  const key = env.TRIPKEEP_VIC_KEY?.trim()
  const watch = key && /^[!-~]{1,512}$/u.test(key) ? createVictoria(key) : undefined
  server.middlewares.use(
    gateway(
      env,
      watch,
      fetch,
      server.httpServer ? { server: server.httpServer } : undefined,
      c.inlineConfig.envDir === false ? undefined : windowsVictoriaStore(c.root),
    ),
  )
}
export default defineConfig({
  plugins: [
    { name: 'tripkeep-loopback', configureServer: localBridge, configurePreviewServer: localBridge },
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'Tripkeep · Melbourne travel',
        short_name: 'Tripkeep',
        lang: 'en-AU',
        // The plugin derives start_url and scope from Vite's base. The app ID defaults to start_url.
        display: 'standalone',
        description: 'Keep your Melbourne transit trips, walks and drives.',
        theme_color: '#17251c',
        background_color: '#f3f7f1',
        icons: [
          { src: 'cat-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'cat-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'cat-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\/tripkeep\//],
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2,bin}'],
        // Only load speech code and the selected English or Mandarin model on a voice tap.
        globIgnores: [
          '**/node_modules/**/*',
          '**/melbourne-details-*.bin',
          '**/voice-model-*.js',
          '**/localSpeech-*.js',
          '**/vosk-*.js',
          '**/icon-*.png',
          '**/apple-touch-icon.png',
        ],
        runtimeCaching: [
          // Fetch only the pictured places the rider opens.
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              new URL('.', url).href === new URL('assets/', self.location.href).href &&
              /\/assets\/[\w-]+\.jpg$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'tripkeep-place-photos-v1',
              expiration: { maxEntries: 12, maxAgeSeconds: 30 * 86400 },
            },
          },
          // Immutable, public local directory. Only cache it after opening a place.
          // Old hashes are bounded, weather and connection endpoints are excluded.
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              new URL('.', url).href === new URL('assets/', self.location.href).href &&
              /\/assets\/melbourne-details-[\w-]+\.bin$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'tripkeep-place-contacts-v1',
              expiration: { maxEntries: 2, maxAgeSeconds: 30 * 86400 },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              new URL('.', url).href === new URL('assets/', self.location.href).href &&
              /\/assets\/(?:voice-model|localSpeech|vosk)-[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'tripkeep-voice-runtime-v2', expiration: { maxEntries: 4 } },
          },
        ],
        maximumFileSizeToCacheInBytes: 3000000,
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 1250,
    rollupOptions: {
      output: {
        // Shared CJS shims must never make the application depend on the Vosk worker at startup.
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes('commonjsHelpers.js')) return 'interop'
          if (id.includes('/node_modules/vosk-browser/')) return 'voice-model'
          if (id.includes('/node_modules/pinyin-pro/')) return 'place-sounds'
        },
      },
    },
  },
})
