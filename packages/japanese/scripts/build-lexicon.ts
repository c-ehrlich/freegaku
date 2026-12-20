// Builds the extension's word list from JMdict (© EDRDG, CC BY-SA 4.0).
//   pnpm build-lexicon          downloads the pinned jmdict-simplified release
//   pnpm build-lexicon <json>   uses an unpacked jmdict-eng-*.json
// Rerun after bumping RELEASE; the output is checked in.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const RELEASE = '3.6.2+20261215195728';
const OUT = resolve(import.meta.dirname, '../../../apps/extension/public/lexicon.bin');

interface Form {
  text: string;
  common: boolean;
  tags: string[];
}
interface Word {
  kanji: Form[];
  kana: Form[];
  sense: Array<{ partOfSpeech: string[]; misc: string[] }>;
}

function loadWords(): Word[] {
  const local = process.argv[2];
  if (local) return (JSON.parse(readFileSync(local, 'utf8')) as { words: Word[] }).words;
  const dir = mkdtempSync(join(tmpdir(), 'jmdict-'));
  try {
    const tag = encodeURIComponent(RELEASE);
    const url = `https://github.com/scriptin/jmdict-simplified/releases/download/${tag}/jmdict-eng-${tag}.json.tgz`;
    execFileSync('curl', ['-fsSL', '-o', join(dir, 'jmdict.tgz'), url]);
    execFileSync('tar', ['xzf', 'jmdict.tgz'], { cwd: dir });
    const json = readdirSync(dir).find((f) => f.endsWith('.json'))!;
    return (JSON.parse(readFileSync(join(dir, json), 'utf8')) as { words: Word[] }).words;
  } finally {
    rmSync(dir, { recursive: true });
  }
}

function inflectionClass(pos: string): string | null {
  if (/^v5(?:[ukgstnbmr]|k-s|u-s|r-i|aru)$/.test(pos)) return pos;
  if (pos === 'v1' || pos === 'v1-s') return 'v1';
  if (pos === 'vk' || pos === 'adj-ix') return pos;
  if (pos === 'vs-i' || pos === 'vs-s') return 'vs';
  if (pos === 'vs') return 'sn';
  if (pos === 'adj-i') return 'adj';
  return null;
}

const ROW_E: Record<string, string> = {
  う: 'え', く: 'け', ぐ: 'げ', す: 'せ', つ: 'て', ぬ: 'ね', ぶ: 'べ', む: 'め', る: 'れ',
};
const hiragana = (s: string) =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
// Search-only and outdated forms exist to be looked up, not to be found in text.
const usable = (f: Form) =>
  !f.tags.some((t) => t === 'sK' || t === 'sk' || t === 'ok') &&
  !/\s/.test(f.text) &&
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(f.text); // not １００ for ひゃく

const IRREGULAR = new Set(['io', 'iK', 'rK', 'oK', 'ik', 'rk']);
const irregular = (f: Form) => f.tags.some((t) => IRREGULAR.has(t));

const words = loadWords();
const pos = (w: Word) => new Set(w.sense.flatMap((s) => s.partOfSpeech));
const transitiveIchidan = new Set(
  words
    .filter((w) => pos(w).has('v1') && pos(w).has('vt'))
    .flatMap((w) => w.kanji.filter(usable).map((k) => k.text)),
);

const transitiveIchidanKana = new Set(
  words
    .filter((w) => pos(w).has('v1') && pos(w).has('vt') && w.kana.some((k) => k.common))
    .flatMap((w) => w.kana.filter(usable).map((k) => k.text)),
);
const regularForms = new Set(
  words.flatMap((w) => [...w.kanji, ...w.kana].filter((f) => usable(f) && !irregular(f)).map((f) => f.text)),
);
// 下る is an irregular 下がる but a regular くだる; 伝染る is mostly the noun 伝染.
const ownForm = (f: Form) =>
  usable(f) && !(irregular(f) && (regularForms.has(f.text) || regularForms.has(f.text.slice(0, -1))));

const lines: string[] = [];
for (const w of words) {
  const kanji = w.kanji.filter(ownForm).map((k) => k.text.normalize('NFKC').toLowerCase());
  const kana = w.kana.filter(ownForm).map((k) => k.text.normalize('NFKC'));
  // 入れる is its own verb, not "can enter"; 読める really is "can read" (vi).
  const potential = (form: string) => form.slice(0, -1) + ROW_E[form.slice(-1)] + 'る';
  const separatePotential =
    (kanji.some((k) => transitiveIchidan.has(potential(k))) ? '!' : '') +
    (kana.some((k) => transitiveIchidanKana.has(potential(k))) ? '~' : '');
  if (kana.length === 0) continue;
  const classes = new Set<string>();
  for (const p of pos(w)) {
    const cls = inflectionClass(p);
    if (cls) classes.add(cls.startsWith('v5') ? cls + separatePotential : cls);
  }
  if ([...classes].some((c) => c !== 'sn')) classes.delete('sn');
  // A word with one spelling and no inflection has nothing to expand to.
  if (classes.size === 0 && new Set([...kanji, ...kana].map(hiragana)).size < 2) continue;
  const flags =
    ([...w.kanji, ...w.kana].some((f) => f.common) ? 'c' : '') +
    (w.sense[0]?.misc.includes('uk') ? 'k' : '');
  lines.push([kanji.join(' '), kana.join(' '), [...classes].join(' '), flags].join('\t'));
}
const packed = gzipSync(lines.join('\n'), { level: 9 });
writeFileSync(OUT, packed);
console.log(`${lines.length} words, ${(packed.length / 1e6).toFixed(2)} MB → ${OUT}`);
