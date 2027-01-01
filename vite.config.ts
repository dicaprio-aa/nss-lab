import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: false,
      includeAssets: [
        'nss-logo.png',
        'icon-192.png',
        'icon-512.png',
        'offline.html',
      ],
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico,woff2}'],
        navigateFallback: '/offline.html',
        navigateFallbackDenylist: [
          /^\/auth\/v1\//,
          /^\/rest\/v1\//,
          /^\/storage\/v1\//,
          /^\/functions\/v1\//,
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
})
