import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { configDefaults } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // Scoped deliberately: near-kit and the wallet layer only need Buffer, a
    // `global` shim and `process`. Polyfilling everything pulled ~200 KB of
    // unused Node shims into the entry chunk.
    //
    // `process` is not optional despite looking it: near-connect-hooks pulls in
    // is-my-json-valid -> generate-function -> util, which reads
    // process.env.NODE_DEBUG at module scope. The rollup build does not reach
    // that read, which is why it stayed green, but esbuild's dep pre-bundling
    // does — so without the shim `npm run dev` dies on `process is not defined`
    // before React mounts and serves a blank page.
    nodePolyfills({
      include: ['buffer'],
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
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    // service/ has its own node:test suite (`npm test` inside service/).
    exclude: [...configDefaults.exclude, 'service/**'],
  },
})
