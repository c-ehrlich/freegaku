import { defineConfig } from 'vite';

// The extension only answers pages on this port: see PLAYER_ORIGINS in
// apps/extension/src/lib/player-bridge.ts.
const server = { port: 4990, strictPort: true };

export default defineConfig({
  server,
  preview: server,
  build: { target: 'esnext', chunkSizeWarningLimit: 3000 },
});
