import { defineConfig } from 'vite';

// The extension only answers pages on this port: see PLAYER_URLS in
// apps/extension/src/lib/player-bridge.ts.
const server = { port: 4990, strictPort: true };

export default defineConfig({
  base: './', // served from /freegaku/ on GitHub Pages
  server,
  preview: server,
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        // The decoders import mediabunny and Vite's import helper. In the main
        // chunk those would give them a new name on every deploy, which breaks
        // them for pages already open.
        manualChunks: (id) =>
          /\/node_modules\/mediabunny\/|vite\/preload-helper/.test(id) ? 'mediabunny' : undefined,
      },
    },
  },
});
