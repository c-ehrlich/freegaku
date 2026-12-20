import type { InflectionClass } from './inflect';
import { toHiragana } from './kana';

export interface LexiconEntry {
  /** Spellings with kanji, most usual first; empty for kana-only words. */
  kanji: string[];
  kana: string[];
  classes: InflectionClass[];
  common: boolean;
  /** Usually written in kana. */
  usuallyKana: boolean;
}

/**
 * The word list built by scripts/build-lexicon.ts: one word per line,
 * `kanji kanji\tkana kana\tclass class\tflags`. Lines are parsed only when
 * looked up, since there are some 200 000 of them.
 */
export class Lexicon {
  private readonly lines: string[];
  private readonly index = new Map<string, number | number[]>();

  constructor(tsv: string) {
    this.lines = tsv.split('\n').filter(Boolean);
    this.lines.forEach((line, i) => {
      const [kanji = '', kana = ''] = line.split('\t', 2);
      const forms = toHiragana(kanji ? `${kanji} ${kana}` : kana).split(' ');
      for (const form of new Set(forms)) {
        const seen = this.index.get(form);
        if (seen === undefined) this.index.set(form, i);
        else if (typeof seen === 'number') this.index.set(form, [seen, i]);
        else seen.push(i);
      }
    });
  }

  /** Words with this spelling or reading, kana type ignored. */
  lookup(form: string): LexiconEntry[] {
    const found = this.index.get(toHiragana(form));
    if (found === undefined) return [];
    return (typeof found === 'number' ? [found] : found).map((i) => parseLine(this.lines[i]!));
  }
}

function parseLine(line: string): LexiconEntry {
  const [kanji = '', kana = '', classes = '', flags = ''] = line.split('\t');
  const list = (s: string) => (s ? s.split(' ') : []);
  return {
    kanji: list(kanji),
    kana: list(kana),
    classes: list(classes),
    common: flags.includes('c'),
    usuallyKana: flags.includes('k'),
  };
}
