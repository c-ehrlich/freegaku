import { ASSISTANT_PORT } from '../lib/messages';
import type { AssistantPortServerMessage } from '../lib/messages';
import {
  PLAYER_ORIGINS,
  PLAYER_SETTINGS,
  isPageMessage,
  postFromExtension,
} from '../lib/player-bridge';
import type { PlayerCommand, PlayerSettings } from '../lib/player-bridge';
import { getSettings, onSettingsChanged } from '../lib/settings';
import type { M2Settings } from '../lib/settings';

// Relays between the player page (apps/player) and the background.
export default defineContentScript({
  matches: PLAYER_ORIGINS.map((origin) => `${origin}/*`),
  runAt: 'document_idle',
  main() {
    const ports = new Map<string, Browser.runtime.Port>();

    const announce = (settings: M2Settings): void => {
      postFromExtension({
        type: 'ready',
        settings: Object.fromEntries(PLAYER_SETTINGS.map((key) => [key, settings[key]])) as unknown as PlayerSettings,
      });
    };

    window.addEventListener('message', (event) => {
      if (!isPageMessage(event)) return;
      const data = event.data;
      switch (data.type) {
        case 'probe':
          void getSettings().then(announce);
          return;
        case 'request': {
          const { id, message } = data;
          void browser.runtime
            .sendMessage(message)
            .catch((error: unknown) => ({
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            }))
            .then((response: unknown) => postFromExtension({ type: 'response', id, response }));
          return;
        }
        case 'assistant-start': {
          const { id } = data;
          const port = browser.runtime.connect({ name: ASSISTANT_PORT });
          ports.set(id, port);
          port.onMessage.addListener((message: unknown) =>
            postFromExtension({ type: 'assistant', id, message: message as AssistantPortServerMessage }),
          );
          port.onDisconnect.addListener(() => {
            ports.delete(id);
            postFromExtension({ type: 'assistant-end', id });
          });
          port.postMessage(data.start);
          return;
        }
        case 'assistant-cancel':
          ports.get(data.id)?.disconnect(); // aborts the OpenRouter request
          ports.delete(data.id);
          return;
      }
    });

    // Browser-level shortcuts (Alt+T, Alt+M) arrive through the background.
    browser.runtime.onMessage.addListener((message: { type?: string }) => {
      if (message?.type === 'm2-toggle-sidebar' || message?.type === 'm2-mine-current') {
        postFromExtension({ type: 'command', command: message.type satisfies PlayerCommand });
      }
    });

    onSettingsChanged(announce);
    void getSettings().then(announce);
  },
});
