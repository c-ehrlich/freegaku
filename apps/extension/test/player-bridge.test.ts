import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PLAYER_CHANNEL, PLAYER_VERSION, isPageMessage } from '../src/lib/player-bridge';

const page = {};
const origin = 'http://localhost:4990';

beforeEach(() => {
  vi.stubGlobal('window', page);
  vi.stubGlobal('location', { origin });
});
afterEach(() => vi.unstubAllGlobals());

const accepts = (data: object, event: object = {}): boolean =>
  isPageMessage({
    source: page,
    origin,
    data: { channel: PLAYER_CHANNEL, version: PLAYER_VERSION, from: 'page', ...data },
    ...event,
  } as MessageEvent);

it('relays only the background messages the player needs', () => {
  expect(accepts({ type: 'request', id: '1', message: { type: 'm2-mine' } })).toBe(true);
  expect(accepts({ type: 'request', id: '1', message: { type: 'm2-screenshot' } })).toBe(false);
  expect(accepts({ type: 'request', id: '1', message: null })).toBe(false);
  expect(accepts({ type: 'request', message: { type: 'm2-mine' } })).toBe(false);
});

it('ignores other windows, origins, versions and its own replies', () => {
  expect(accepts({ type: 'probe' })).toBe(true);
  expect(accepts({ type: 'probe' }, { source: {} })).toBe(false);
  expect(accepts({ type: 'probe' }, { origin: 'http://localhost:1' })).toBe(false);
  expect(accepts({ type: 'probe', version: 99 })).toBe(false);
  expect(accepts({ type: 'probe', from: 'extension' })).toBe(false);
});
