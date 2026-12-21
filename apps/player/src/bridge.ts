// The sidebar is the extension's own code and talks to a WebExtension
// `browser` global. This page has none, so this module provides one: storage
// lives in localStorage, loose search runs here, and everything else is
// relayed to the extension when it is installed. Import it before the sidebar.
import type {
  AssistantPortClientMessage,
  AssistantPortServerMessage,
  HelpLink,
} from '@migaku2/extension/lib/messages';
import { loadLexicon } from '@migaku2/extension/lib/lexicon';
import { isExtensionMessage, postFromPage } from '@migaku2/extension/lib/player-bridge';
import type { PlayerCommand, PlayerPageMessage, PlayerSettings } from '@migaku2/extension/lib/player-bridge';
import { DEFAULT_SETTINGS } from '@migaku2/extension/lib/settings';
import { expandQuery } from '@migaku2/japanese';
import lexiconUrl from '../../extension/public/lexicon.bin?url';

export const NOT_CONNECTED = 'This needs the Freegaku extension.';
/** Also linked from the start page (index.html). */
export const INSTALL_LINK: HelpLink = {
  label: 'How to install it',
  url: 'https://github.com/c-ehrlich/freegaku/tree/main/apps/extension#readme',
};

type RequestMessage = Extract<PlayerPageMessage, { type: 'request' }>['message'];

export const extension = {
  connected: false,
  settings: DEFAULT_SETTINGS as PlayerSettings,
  onConnected: undefined as (() => void) | undefined,
  onCommand: undefined as ((command: PlayerCommand) => void) | undefined,
};

const responses = new Map<string, (response: unknown) => void>();
const assistants = new Map<string, { message: (m: AssistantPortServerMessage) => void; end: () => void }>();

window.addEventListener('message', (event) => {
  if (!isExtensionMessage(event)) return;
  const data = event.data;
  switch (data.type) {
    case 'ready':
      extension.settings = data.settings;
      if (!extension.connected) {
        extension.connected = true;
        extension.onConnected?.();
      }
      return;
    case 'response':
      responses.get(data.id)?.(data.response);
      responses.delete(data.id);
      return;
    case 'assistant':
      assistants.get(data.id)?.message(data.message);
      return;
    case 'assistant-end':
      assistants.get(data.id)?.end();
      assistants.delete(data.id);
      return;
    case 'command':
      extension.onCommand?.(data.command);
      return;
  }
});

/** 2.6 MB, so worth starting before the first loose search asks for it. */
export const loadWordList = () => loadLexicon(lexiconUrl);

/** Same answers as the extension's background, including when it's missing. */
export async function sendMessage(message: { type: string; [key: string]: unknown }): Promise<unknown> {
  if (message.type === 'm2-expand-query') {
    return { ok: true, words: expandQuery(String(message.query ?? ''), await loadWordList()) };
  }
  if (!extension.connected) return { ok: false, error: NOT_CONNECTED };
  const id = crypto.randomUUID();
  return await new Promise((resolve) => {
    responses.set(id, resolve);
    postFromPage({ type: 'request', id, message: message as unknown as RequestMessage });
  });
}

/** Stands in for the assistant port (see assistant-client.ts). */
function connect() {
  const id = crypto.randomUUID();
  const onMessage: Array<(m: unknown) => void> = [];
  const onDisconnect: Array<() => void> = [];
  return {
    onMessage: { addListener: (l: (m: unknown) => void) => onMessage.push(l) },
    onDisconnect: { addListener: (l: () => void) => onDisconnect.push(l) },
    postMessage(start: AssistantPortClientMessage) {
      if (!extension.connected) {
        const result = { ok: false as const, error: NOT_CONNECTED, link: INSTALL_LINK };
        queueMicrotask(() => onMessage.forEach((l) => l({ type: 'done', result })));
        return;
      }
      assistants.set(id, {
        message: (m) => onMessage.forEach((l) => l(m)),
        end: () => onDisconnect.forEach((l) => l()),
      });
      postFromPage({ type: 'assistant-start', id, start });
    },
    disconnect() {
      if (assistants.delete(id)) postFromPage({ type: 'assistant-cancel', id });
    },
  };
}

const STORAGE_PREFIX = 'freegaku:';

export const storage = {
  get(key: string): unknown {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_PREFIX + key) ?? 'null') ?? undefined;
    } catch {
      return undefined;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch {
      // Blocked or full: the preference just isn't remembered.
    }
  },
};

(globalThis as { browser?: unknown }).browser = {
  runtime: { sendMessage, connect },
  storage: {
    local: {
      get: async (keys: string | string[]) =>
        Object.fromEntries([keys].flat().map((key) => [key, storage.get(key)])),
      set: async (values: Record<string, unknown>) =>
        Object.entries(values).forEach(([key, value]) => storage.set(key, value)),
    },
  },
};

postFromPage({ type: 'probe' }); // the content script may have loaded first
