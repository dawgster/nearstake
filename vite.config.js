import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { configDefaults } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // Scoped deliberately: near-kit and the wallet layer only need Buffer and a
    // `global` shim. Polyfilling everything pulled ~200 KB of unused Node shims
    // into the entry chunk.
    nodePolyfills({
      include: ['buffer'],
      globals: { Buffer: true, global: true, process: false },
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
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    // service/ has its own node:test suite (`npm test` inside service/).
    exclude: [...configDefaults.exclude, 'service/**'],
  },
})
