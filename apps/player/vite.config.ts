import { defineConfig } from 'vite';

// The extension only answers pages on this port: see PLAYER_URLS in
// apps/extension/src/lib/player-bridge.ts.
const server = { port: 4990, strictPort: true };

export default defineConfig({
  base: './', // served from /freegaku/ on GitHub Pages
  server,
  preview: server,
  build: { target: 'esnext', chunkSizeWarningLimit: 3000 },
});
