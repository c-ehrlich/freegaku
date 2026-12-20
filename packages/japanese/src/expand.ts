import { foldQuery } from '@migaku2/subtitles';
import { baseCandidates, inflectedPattern } from './inflect';
import { KANJI, escapeRegExp, hasKanji, toHiragana } from './kana';
import type { Lexicon, LexiconEntry } from './lexicon';

/** A dictionary word the query may mean, as regex sources over
 * hiragana-folded text. Plain data, so it can cross extension messages. */
export interface LooseWord {
  /** Its usual spelling, for showing the learner what is being matched. */
  label: string;
  /** A verb or adjective. */
  inflects: boolean;
  /** Forms containing kanji. */
  kanji: string[];
  /** All-kana forms, which need care about where in the text they match. */
  kana: string[];
}

interface Candidate {
  entry: LexiconEntry;
  /** The dictionary form the query resolved to. */
  base: string;
}

/** A one-kanji noun found inside another word is a different word: 会 in 会社
 * or 会う. Followed by a particle it stands alone. */
function nounPattern(form: string): string {
  const literal = escapeRegExp(form);
  if (form.length > 1 || !hasKanji(form)) return literal;
  return `(?<![${KANJI}])${literal}(?![${KANJI}])(?:(?![ぁ-ん])|(?=[がをはにでともへのやかだよね]|な[らのん]|じゃ|まで|さえ|しか))`;
}

const labelOf = (entry: LexiconEntry) => entry.kanji[0] ?? entry.kana[0]!;
const isVerbOrAdjective = (cls: string) => cls !== 'sn';

function resolve(query: string, lexicon: Lexicon): Candidate[] {
  const direct = lexicon.lookup(query).map((entry) => ({ entry, base: query }));
  // もってくる is a word; don't also read it as a form of もつ. But いって is
  // both the noun 一手 and a form of 行く and 言う.
  if (direct.some(({ entry }) => entry.classes.some(isVerbOrAdjective))) return direct;
  const derived: Candidate[] = [];
  for (const base of new Set(baseCandidates(query))) {
    if (base === query) continue;
    for (const entry of lexicon.lookup(base)) {
      const fits = entry.classes.some((cls) => {
        const pattern = inflectedPattern(base, cls);
        return pattern !== null && new RegExp(`^(?:${pattern})$`).test(query);
      });
      // しよう is 使用 and not every form of する.
      if (!fits || (direct.length > 0 && labelOf(entry) === 'する')) continue;
      derived.push({ entry, base });
    }
  }
  return [...direct, ...derived];
}

/** The words a query may mean, in any spelling and inflection. Empty when the
 * query is not a word we know, or is a single kana (too ambiguous to expand). */
export function expandQuery(query: string, lexicon: Lexicon): LooseWord[] {
  const folded = toHiragana(foldQuery(query));
  if (!folded || (folded.length === 1 && !hasKanji(folded))) return [];
  const candidates = resolve(folded, lexicon);
  const anyCommon = candidates.some(({ entry }) => entry.common);
  const words = new Map<string, LooseWord>();
  // Usual words first: the order words are listed in.
  for (const { entry } of [...candidates].sort((a, b) => Number(b.entry.common) - Number(a.entry.common))) {
    const label = labelOf(entry);
    const word = words.get(label) ?? { label, inflects: false, kanji: [], kana: [] };
    word.inflects ||= entry.classes.some(isVerbOrAdjective);
    words.set(label, word);
    const forms = new Set([...entry.kanji, ...entry.kana].map(toHiragana));
    for (const form of forms) {
      const kanji = hasKanji(form);
      // Rare homophones only count when spelled out.
      if (!kanji && (form.length < 2 || (anyCommon && !entry.common && !entry.usuallyKana))) continue;
      const target = kanji ? word.kanji : word.kana;
      const patterns = entry.classes.flatMap((cls) => inflectedPattern(form, cls) ?? []);
      for (const p of patterns.length > 0 ? patterns : [nounPattern(form)]) {
        if (!target.includes(p)) target.push(p);
      }
    }
  }
  return [...words.values()].filter((w) => w.kanji.length + w.kana.length > 0);
}
