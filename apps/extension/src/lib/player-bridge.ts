// The player (apps/player) is an ordinary web page, because Yomitan can't scan
// pages that belong to an extension. It draws the sidebar itself and reaches
// Anki, the settings and OpenRouter through a content script, over the
// postMessage protocol below.
import type { AssistantPortClientMessage, AssistantPortServerMessage } from './messages';
import type { M2Settings } from './settings';

/** Where the player lives. Only these addresses, and anything below them, can
 * use the bridge: the GitHub Pages origin is shared with other projects. */
export const PLAYER_URLS = [
  'https://c-ehrlich.github.io/freegaku/',
  'http://localhost:4990/',
  'http://127.0.0.1:4990/',
];

export const PLAYER_CHANNEL = 'freegaku-player' as const;
/** Bump on incompatible changes: the page and the extension update separately. */
export const PLAYER_VERSION = 1;

/** The settings the player uses. Never the OpenRouter key or worker token. */
export const PLAYER_SETTINGS = [
  'padStartMs',
  'padEndMs',
  'overlayKey',
  'imageMaxWidth',
  'jpegQuality',
] as const satisfies Array<keyof M2Settings>;
export type PlayerSettings = Pick<M2Settings, (typeof PLAYER_SETTINGS)[number]>;

/** Background messages the page may send. */
export const PLAYER_REQUESTS = [
  'm2-anki-check',
  'm2-target-check',
  'm2-mine',
  'm2-store-audio',
  'm2-open-settings',
] as const;

export type PlayerCommand = 'm2-toggle-sidebar' | 'm2-mine-current';

interface Envelope {
  channel: typeof PLAYER_CHANNEL;
  version: typeof PLAYER_VERSION;
}

export type PlayerPageMessage = Envelope & { from: 'page' } & (
    | { type: 'probe' }
    | { type: 'request'; id: string; message: { type: (typeof PLAYER_REQUESTS)[number] } }
    | { type: 'assistant-start'; id: string; start: AssistantPortClientMessage }
    | { type: 'assistant-cancel'; id: string }
  );

export type PlayerExtensionMessage = Envelope & { from: 'extension' } & (
    /** Sent on load, in answer to a probe, and when settings change. */
    | { type: 'ready'; settings: PlayerSettings }
    | { type: 'response'; id: string; response: unknown }
    | { type: 'assistant'; id: string; message: AssistantPortServerMessage }
    | { type: 'assistant-end'; id: string }
    | { type: 'command'; command: PlayerCommand }
  );

type WithoutEnvelope<T> = T extends unknown ? Omit<T, 'channel' | 'version' | 'from'> : never;

export function postFromPage(message: WithoutEnvelope<PlayerPageMessage>): void {
  post({ from: 'page', ...message });
}

export function postFromExtension(message: WithoutEnvelope<PlayerExtensionMessage>): void {
  post({ from: 'extension', ...message });
}

function post(message: object): void {
  window.postMessage({ channel: PLAYER_CHANNEL, version: PLAYER_VERSION, ...message }, location.origin);
}

export function isPageMessage(event: MessageEvent<unknown>): event is MessageEvent<PlayerPageMessage> {
  if (!isEnvelope(event, 'page')) return false;
  const data = event.data as Record<string, unknown>;
  if (data.type === 'probe') return true;
  if (typeof data.id !== 'string' || !data.id) return false;
  if (data.type === 'request') {
    const type = (data.message as { type?: unknown } | null)?.type;
    return (PLAYER_REQUESTS as readonly unknown[]).includes(type);
  }
  // The background validates the request itself.
  return data.type === 'assistant-start' || data.type === 'assistant-cancel';
}

export function isExtensionMessage(
  event: MessageEvent<unknown>,
): event is MessageEvent<PlayerExtensionMessage> {
  return isEnvelope(event, 'extension');
}

function isEnvelope(event: MessageEvent<unknown>, from: 'page' | 'extension'): boolean {
  if (event.source !== window || event.origin !== location.origin) return false;
  const data = event.data as Record<string, unknown> | null;
  return (
    typeof data === 'object' &&
    data !== null &&
    data.channel === PLAYER_CHANNEL &&
    data.version === PLAYER_VERSION &&
    data.from === from
  );
}
