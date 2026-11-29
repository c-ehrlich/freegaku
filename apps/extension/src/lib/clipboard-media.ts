// Helpers behind the capture editor's copy buttons. Browsers can't put audio
// on the clipboard, so audio goes into Anki's media folder and the editor
// copies its [sound:] tag, which plays once pasted into any Anki field.
import type { M2StoreAudioRequest, M2StoreAudioResponse, MineResponse } from './messages';

/** Throws AnkiConnect's friendly error before anything audible happens. */
export async function assertAnkiReachable(): Promise<void> {
  const ping = (await browser.runtime.sendMessage({ type: 'm2-anki-check' })) as MineResponse;
  if (!ping.ok) throw new Error(ping.error);
}

export async function storeAudioTag(audioBase64: string, filenameHint: string): Promise<string> {
  const message: M2StoreAudioRequest = { type: 'm2-store-audio', audioBase64, filenameHint };
  const res = (await browser.runtime.sendMessage(message)) as M2StoreAudioResponse | undefined;
  if (!res?.ok) throw new Error(res?.error ?? 'Anki did not store the audio.');
  return `[sound:${res.filename}]`;
}
