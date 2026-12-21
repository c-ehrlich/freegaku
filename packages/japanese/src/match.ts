import { buildSearchText, findExact, foldQuery } from '@migaku2/subtitles';
import type { SearchText, TextRange } from '@migaku2/subtitles';
import type { LooseWord } from './expand';
import { GRAMMAR, GRAMMAR_WORDS } from './inflect';
import { KANJI, toHiragana } from './kana';

export interface LooseRange extends TextRange {
  /** Contains the query as typed. */
  exact: boolean;
  /** Label of the dictionary word matched; null when only the characters matched. */
  word: string | null;
}

const KATAKANA = /[ァ-ヺー]/;
const HIRAGANA = /[ぁ-ん]/;
/** How much text around a match to segment: enough for a few words of context. */
const SEGMENT_CONTEXT = 14;
const IS_KANJI = new RegExp(`[${KANJI}]`);

/** Whether an all-kana match can stand where it does, rather than being a
 * slice of other words. */
function plausibleKana(original: string, start: number, end: number): boolean {
  const before = original[start - 1] ?? '';
  const after = original[end] ?? '';
  if (IS_KANJI.test(before) && !KATAKANA.test(original[start]!)) {
    // Okurigana (かう in 向かう), unless that kanji ends a compound or a
    // count: 参加できない, 1時間かかる.
    const lone = start < 2 || HIRAGANA.test(original[start - 2]!);
    return !lone && startsWord(original, start, end);
  }
  // The middle of a katakana word: とって in ミスト|って, ドル in リードル.
  if (KATAKANA.test(before) && KATAKANA.test(original[start]!)) return false;
  if (KATAKANA.test(original[end - 1]!) && KATAKANA.test(after)) return false;
  return !HIRAGANA.test(before) || startsWord(original, start, end);
}

let segmenter: Intl.Segmenter | undefined;

/** Whether the browser's own word segmenter sees a word starting here. It
 * splits too eagerly to find words with, but rules out たった in わたった. */
function startsWord(original: string, start: number, end: number): boolean {
  segmenter ??= new Intl.Segmenter('ja', { granularity: 'word' });
  let from = start;
  while (from > 0 && start - from < SEGMENT_CONTEXT && !/[\s。、]/.test(original[from - 1]!)) from--;
  for (const { index } of segmenter.segment(original.slice(from, end + 6))) {
    if (index >= start - from) return index === start - from;
  }
  return false;
}

/** Fixed for a transcript, so kept while it is searched with one query after another. */
const grammarCache = new WeakMap<SearchText, Uint32Array>();

/** For each position, where the grammar covering it ends; 0 outside grammar. */
function grammarEnds(text: SearchText, folded: string): Uint32Array {
  const cached = grammarCache.get(text);
  if (cached) return cached;
  const ends = new Uint32Array(folded.length);
  for (const pattern of GRAMMAR) {
    for (const m of folded.matchAll(new RegExp(pattern, 'g'))) {
      const end = m.index + m[0].length;
      for (let i = m.index; i < end; i++) ends[i] = Math.max(ends[i]!, end);
    }
  }
  grammarCache.set(text, ends);
  return ends;
}

/** Every place the query or one of its words occurs, without overlaps.
 * Always covers what findExact finds. */
export function findLoose(text: SearchText, query: string, words: readonly LooseWord[]): LooseRange[] {
  const original = text.text;
  const folded = toHiragana(original);
  const exact = findExact(text, query);
  const candidates: LooseRange[] = exact.map((r) => ({ ...r, exact: true, word: null }));

  const typed = toHiragana(foldQuery(query));
  for (let at = typed ? folded.indexOf(typed) : -1; at >= 0; at = folded.indexOf(typed, at + 1)) {
    if (typed.length > 2 || plausibleKana(original, at, at + typed.length)) {
      candidates.push({ index: at, length: typed.length, exact: false, word: null });
    }
  }
  const grammar = words.some((w) => w.kana.length > 0) ? grammarEnds(text, folded) : null;
  for (const word of words) {
    const isGrammar = GRAMMAR_WORDS.has(word.label);
    for (const [patterns, kana] of [[word.kanji, false], [word.kana, true]] as const) {
      for (const pattern of patterns) {
        for (const m of folded.matchAll(new RegExp(pattern, 'g'))) {
          const end = m.index + m[0].length;
          if (!m[0]) continue;
          if (kana) {
            if (!plausibleKana(original, m.index, end)) continue;
            if (!isGrammar && grammar![m.index]! >= end) continue;
            // Verbs keep a hiragana ending: クラス is not 暮らす, トム not 富む.
            if (word.inflects && /^[ァ-ヺー]+$/.test(original.slice(m.index, end))) continue;
          }
          candidates.push({ index: m.index, length: m[0].length, exact: false, word: word.label });
        }
      }
    }
  }

  // Longest match from each place, left to right.
  candidates.sort((a, b) => a.index - b.index || b.length - a.length || Number(b.word !== null) - Number(a.word !== null));
  const out: LooseRange[] = [];
  let end = 0;
  let e = 0;
  for (const c of candidates) {
    if (c.index < end) continue;
    end = c.index + c.length;
    while (e < exact.length && exact[e]!.index + exact[e]!.length <= c.index) e++;
    out.push({ ...c, exact: e < exact.length && exact[e]!.index < end });
  }
  return out;
}

/** Whether a sentence uses the word, in any spelling or conjugation. `words`
 * is the word expanded. */
export function containsWord(sentence: string, word: string, words: readonly LooseWord[]): boolean {
  return findLoose(buildSearchText([{ start: 0, end: 0, text: sentence }]), word, words).length > 0;
}
