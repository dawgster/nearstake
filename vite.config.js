import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { configDefaults } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // Scoped deliberately: near-kit and the wallet layer only need Buffer, a
    // `global` shim, and `process`. Polyfilling everything pulled ~200 KB of
    // unused Node shims into the entry chunk.
    //
    // `process` is not optional despite the small cost. near-connect-hooks
    // reaches is-my-json-valid -> generate-function -> util, and util touches
    // bare `process` at module scope. Production tree-shook that path away, but
    // dev pre-bundles the CJS graph intact, so with process: false `npm run dev`
    // died on "ReferenceError: process is not defined" and rendered a blank
    // page — the documented way to run this project did not work at all.
    nodePolyfills({
      include: ['buffer', 'process'],
      globals: { Buffer: true, global: true, process: true },
    }),
    react(),
  ],
  resolve: {
    alias: {
      '@': '/src',
      buffer: 'buffer',
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          motion: ['motion'],
          near: ['near-kit', 'near-connect-hooks', '@hot-labs/near-connect'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    // Vite loads .env.local for tests too, so a developer who points their
    // local build at the real profile/history services silently flipped every
    // "no service configured" test into the configured branch. The suite
    // describes behaviour, not whoever's machine it runs on: pin these off and
    // let the tests that want them set them explicitly.
    env: {
      VITE_PROFILE_API_BASE_URL: '',
      VITE_VALIDATOR_HISTORY_API_BASE_URL: '',
    },
    setupFiles: ['./src/test/setup.ts'],
    // globals.css is asserted on directly by src/styles/yellowSurfaces.test.ts.
    // Without this vitest hands a `?raw` import of it back as an empty string,
    // and a guard that parses nothing passes for the wrong reason.
    css: true,
    restoreMocks: true,
    // service/ has its own node:test suite (`npm test` inside service/).
    exclude: [...configDefaults.exclude, 'service/**'],
  },
})
