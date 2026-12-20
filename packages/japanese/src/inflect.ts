import { KANJI, countKanji, escapeRegExp, hasKanji } from './kana';

/**
 * How a word inflects, named after JMdict's part-of-speech tags:
 * - `v1` ichidan; `v5u`, `v5k`, … godan by row; `v5k-s` 行く, `v5r-i` ある,
 *   `v5aru` くださる, `v5u-s` 問う
 * - `vk` 来る; `vs` する and its compounds; `sn` a noun that takes する
 * - `adj` i-adjective; `adj-ix` いい/よい
 * After a godan class, `!` means its potential is spelled like a separate
 * transitive verb (入る vs 入れる) and `~` that it sounds like one (書ける vs
 * 掛ける), so the potential should not be matched in kanji or kana.
 */
export type InflectionClass = string;

const any = (...alternatives: string[]): string => `(?:${alternatives.join('|')})`;

// Regex sources for what can follow a stem. JS takes the first alternative
// that matches, so longer endings come before their own prefixes.
const ADJ = any('かった(?:ら|り)?', 'く(?:て(?:も|は)?|ない|なかった|なく)?', 'ければ', 'けりゃ', 'きゃ', 'い');
const NAI = any(`な${ADJ}`, 'ねえ', 'ねぇ', 'ん(?![ぁ-ん])');
const MASU = any('ませんでした', 'ません', 'ました(?:ら|り)?', 'まして', 'ましょう', 'ます');
const AFTER_MASU_STEM = [MASU, `た${ADJ}`, 'ながら', 'なさい', 'つつ', 'そう', 'すぎ(?:る|た|て|ない)?', 'やす[いくか]', 'にく[いくか]', '方'];
/** て/た and what contracts onto them. */
const teTa = (voiced: boolean): string => {
  const [te, ta, cha, to] = voiced ? ['で', 'だ', 'じ', 'ど'] : ['て', 'た', 'ち', 'と'];
  const iru = any('る', 'た(?:ら)?', 'て', `な${ADJ}`, MASU, 'れば', 'ん(?=[だでじ])');
  return any(`${ta}(?:ら|り)`, ta, `${te}い?${iru}`, te, `${cha}ゃ(?:う|った|って|い|え|わ)?`, `${to}(?:く|い[たて]|き|け)`);
};
/** Endings of an ichidan stem, including what passives, causatives and potentials become. */
const ICHIDAN_BASIC = any(NAI, ...AFTER_MASU_STEM, teTa(false), 'れば', 'りゃ', 'るな', 'る', 'ず', 'ぬ', 'よう', 'ろ', 'ん(?=[だでじ])');
const ICHIDAN = any(`させられ${ICHIDAN_BASIC}`, `させ${ICHIDAN_BASIC}`, `ら?れ${ICHIDAN_BASIC}`, ICHIDAN_BASIC);

const SHI = any(...AFTER_MASU_STEM, teTa(false), NAI, 'よう', 'ろ');
const SURU = any('する', 'すれば', 'すりゃ', 'すんな', 'すん(?=[だでじ])', `し${SHI}`, `さ(?:せられ|せ|れ)${ICHIDAN_BASIC}`, 'せず', 'せよ', `でき${ICHIDAN_BASIC}`);
const KI = any(...AFTER_MASU_STEM, teTa(false));
const KO = any(NAI, 'ず', 'よう', 'い', `(?:させ|ら?れ)${ICHIDAN_BASIC}`);

const ROWS: Record<string, string> = {
  う: 'わいうえお', く: 'かきくけこ', ぐ: 'がぎぐげご', す: 'さしすせそ', つ: 'たちつてと',
  ぬ: 'なにぬねの', ぶ: 'ばびぶべぼ', む: 'まみむめも', る: 'らりるれろ',
};
const ONBIN: Record<string, string> = {
  う: 'っ', つ: 'っ', る: 'っ', く: 'い', ぐ: 'い', す: 'し', ぬ: 'ん', ぶ: 'ん', む: 'ん',
};

function godan(cls: string, last: string, kanjiStem: boolean): string | null {
  const row = ROWS[last];
  if (!row) return null;
  const [a, i, u, e, o] = row as unknown as [string, string, string, string, string];
  const onbin = cls.startsWith('v5k-s') ? 'っ' : cls.startsWith('v5u-s') ? 'う' : ONBIN[last]!;
  const separatePotential = cls.includes(kanjiStem ? '!' : '~');
  return any(
    `${a}(?:せられ|せ|され|れ)${ICHIDAN_BASIC}`,
    `${a}${any(NAI, 'ず', 'ぬ', 'ざる')}`,
    `${cls.startsWith('v5aru') ? any('い', i) : i}${any(...AFTER_MASU_STEM)}`,
    `${onbin}${teTa('ぐぬぶむ'.includes(last))}`,
    `${e}(?:ば|りゃ)`,
    ...(separatePotential ? [] : [`${e}${ICHIDAN_BASIC}`]),
    `${o}う`,
    `${u}な(?![ぁ-ん])`,
    u,
    ...(last === 'る' ? ['ん(?=[だでじ])'] : []),
    // A bare 買い or 買え is unmistakable after a kanji, noise after kana.
    ...(kanjiStem ? [i, ...(separatePotential ? [] : [e])] : []),
  );
}

/**
 * A regex source matching every form of `base` (its dictionary form) we
 * recognize, or null when `base` does not inflect as `cls`. Forms written
 * with kanji are matched more freely than kana ones, which collide easily.
 */
export function inflectedPattern(base: string, cls: InflectionClass): string | null {
  const kanji = hasKanji(base);
  const last = base.slice(-1);
  const stem = base.slice(0, -1);
  const on = (s: string, endings: string) => escapeRegExp(s) + endings;
  // 現した inside 表現した is the noun 表現 + する, not 現す.
  const notAfterKanji = (s: string) => (kanji && s.length === 1 ? `(?<![${KANJI}])` : '');
  if (cls === 'sn') return on(base, `${SURU}?`);
  if (cls === 'vs') return base.endsWith('する') ? notAfterKanji(base.slice(0, -2)) + on(base.slice(0, -2), SURU) : null;
  if (cls === 'vk') {
    if (base.endsWith('来る')) return on(stem, any('る', 'れば', 'りゃ', KI, KO));
    return base.endsWith('くる') ? on(base.slice(0, -2), any('くる', 'くれば', 'くりゃ', `き${KI}`, `こ${KO}`)) : null;
  }
  if (!stem) return null;
  // Two kanji are distinctive enough on their own (持ち込…, 使い切…), which
  // also forgives dropped okurigana and caption typos.
  const bare = countKanji(stem) >= 2 ? '?' : '';
  if (cls === 'v1') {
    if (last !== 'る') return null;
    return on(stem, ICHIDAN + (bare || (kanji && !hasKanji(stem.slice(-1)) ? '?' : '')));
  }
  if (cls === 'adj') {
    return last === 'い' ? on(stem, any(ADJ, 'さ(?![せれ])', 'そう', 'すぎ(?:る|た|て)?')) : null;
  }
  if (cls === 'adj-ix') {
    const root = base.slice(0, -2);
    return any(escapeRegExp(base), on(kanji ? stem : `${root}よ`, any(ADJ, 'さ', 'そう', 'すぎ(?:る|た|て)?')));
  }
  if (cls.startsWith('v5')) {
    const endings = godan(cls, last, kanji);
    return endings && (last === 'す' ? notAfterKanji(stem) : '') + on(stem, endings + bare);
  }
  return null;
}

/** Dictionary forms `text` could be an inflection of, before checking that
 * such words exist. */
export function* baseCandidates(text: string): Generator<string> {
  for (let i = 0; i <= text.length; i++) {
    const stem = text.slice(0, i);
    if (stem) yield stem; // noun + する
    if (stem) for (const u of Object.keys(ROWS)) yield stem + u;
    if (stem) yield stem + 'い';
    yield stem + 'する';
    yield stem + 'くる';
  }
}

/** Kana grammar that forms of real words hide in: きた is rarely 着た, and なけれ
 * rarely 鳴けれ. Matches of other words wholly inside it are noise. */
export const GRAMMAR = [
  `(?:で|て)?${any(`い${ICHIDAN_BASIC}`, `あ${any('った(?:ら|り)?', 'って', `り${MASU}`, 'る', 'れば', 'ろう')}`)}`,
  `な${any(ADJ, 'さ')}`,
  MASU,
  `く${any('る', 'れば')}|き${any(MASU, teTa(false))}|こ${any(NAI, 'よう')}`,
  `し${any(MASU, teTa(false), NAI, 'よう')}|${any('する', 'すれば')}`,
  `でき${ICHIDAN_BASIC}`,
  'でし(?:た|ょう)|です|だった|だろう',
  // てしまう, ておく, てみる.
  `(?<=[てで])${any(`しま${godan('v5u', 'う', false)}`, `お${godan('v5k', 'く', false)}`, `み${ICHIDAN_BASIC}`)}`,
  // The past of an adjective, たい or ない, not 買った or 勝った.
  '(?<=[ぁ-ん])(?<![をがはにでともへのや])かっ(?:た|て)',
];
/** The words that grammar is made of, by their label in the lexicon. */
export const GRAMMAR_WORDS: ReadonlySet<string> = new Set([
  'いる', '有る', '無い', 'する', '来る', '出来る', 'しまう',
]);
