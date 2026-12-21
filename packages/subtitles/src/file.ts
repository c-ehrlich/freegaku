import { parseAss } from './ass';
import { parseSrt } from './srt';
import type { SubtitleCue } from './types';
import { parseWebVtt } from './webvtt';

/** Parses a subtitle file of any supported format, going by its content:
 * extensions are often wrong. */
export function parseSubtitleFile(bytes: Uint8Array): SubtitleCue[] {
  const text = decodeSubtitleText(bytes);
  if (/^\s*\[(?:Script Info|V4\+? Styles|Events)\]/im.test(text)) return parseAss(text);
  if (/^\uFEFF?WEBVTT/.test(text)) return parseWebVtt(text);
  return parseSrt(text);
}

/** Older Japanese subtitles are rarely UTF-8, and nothing in the file says so. */
export function decodeSubtitleText(bytes: Uint8Array): string {
  const utf16 = utf16Encoding(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  const utf8 = tryDecode(bytes, 'utf-8');
  if (utf8 !== null) return utf8;
  // Most byte sequences are valid in both encodings, but the wrong one reads
  // as rare kanji and half-width katakana instead of kana.
  const candidates = ['shift_jis', 'euc-jp']
    .map((encoding) => tryDecode(bytes, encoding))
    .filter((text) => text !== null)
    .sort((a, b) => kanaScore(b) - kanaScore(a));
  if (candidates[0] !== undefined && kanaScore(candidates[0]) > 0) return candidates[0];
  return new TextDecoder('windows-1252').decode(bytes);
}

function utf16Encoding(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  // Without a BOM: the digits and line breaks every format has leave zero bytes.
  const sample = bytes.subarray(0, 2000);
  let even = 0;
  let odd = 0;
  sample.forEach((byte, i) => {
    if (byte === 0) i % 2 === 0 ? even++ : odd++;
  });
  if (Math.max(even, odd) < sample.length / 10) return null;
  return odd > even ? 'utf-16le' : 'utf-16be';
}

function tryDecode(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function kanaScore(text: string): number {
  const count = (re: RegExp): number => text.match(re)?.length ?? 0;
  return count(/[ぁ-んァ-ヶー、。]/g) - 2 * count(/[｡-ﾟ]/g);
}
