/** Katakana → hiragana, unit for unit, so offsets stay valid. */
export function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

export const KANJI = '\\u3400-\\u4DBF\\u4E00-\\u9FFF々〆';
const HAS_KANJI = new RegExp(`[${KANJI}]`);
const ALL_KANJI = new RegExp(`[${KANJI}]`, 'g');

export function hasKanji(text: string): boolean {
  return HAS_KANJI.test(text);
}

export function countKanji(text: string): number {
  return text.match(ALL_KANJI)?.length ?? 0;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
