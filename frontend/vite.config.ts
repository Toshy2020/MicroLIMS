import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string }

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: null,
      manifest: false,
      workbox: {
        navigateFallback: '/index.html',
        runtimeCaching: [],
        globPatterns: [
          'index.html',
          'assets/*.{js,css,woff2,woff,ttf,svg,png}',
          'manifest.webmanifest',
          'icons/*.png',
        ],
        globIgnores: ['**/help/**'],
      },
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  test: {
    environment: 'jsdom',
    globals: false,
    testTimeout: 20000,
    hookTimeout: 20000,
    setupFiles: ['./src/setupTests.ts'],
    maxWorkers: 4,
    ...(process.env.CI ? {
      reporters: ['default', 'junit'],
      outputFile: { junit: 'test-results/vitest-junit.xml' }
    } : {})
  },
  server: {
    port: process.env.PORT ? Number(process.env.PORT) : 5173,
    // The in-app Help imports the guide chapters (?raw) from ../documents/UserManual/reference.
    fs: { allow: ['.', '../documents/UserManual/reference'] }
  },
  build: {
    chunkSizeWarningLimit: 650,
    // Vite 8 bundles with Rolldown, which rejects the object form of
    // manualChunks. The same three vendor chunks are declared as
    // codeSplitting groups; [\\/] matches both Windows and POSIX paths.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|@remix-run[\\/]router|scheduler|axios|sonner)[\\/]/
            },
            {
              name: 'vendor-mui',
              test: /[\\/]node_modules[\\/](@mui|@emotion)[\\/]/
            },
            {
              name: 'vendor-charts',
              test: /[\\/]node_modules[\\/]recharts[\\/]/
            }
          ]
        }
      }
    }
  }
})
