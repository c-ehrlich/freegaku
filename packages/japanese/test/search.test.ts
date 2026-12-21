// Against the real word list, so these also cover scripts/build-lexicon.ts.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildSearchText, findExact } from '@migaku2/subtitles';
import { describe, expect, it } from 'vitest';
import { GRAMMAR_WORDS } from '../src/inflect';
import { Lexicon, containsWord, expandQuery, findLoose } from '../src/index';

const lexicon = new Lexicon(
  gunzipSync(readFileSync(new URL('../../../apps/extension/public/lexicon.bin', import.meta.url))).toString(),
);

/** Each match as it appears in the (joined) text. */
function find(query: string, ...cues: string[]): string[] {
  const text = buildSearchText(cues.map((t, i) => ({ start: i * 1000, end: i * 1000 + 1000, text: t })));
  return findLoose(text, query, expandQuery(query, lexicon)).map((r) =>
    text.text.slice(r.index, r.index + r.length),
  );
}

describe('loose search', () => {
  it('finds other forms of the same word', () => {
    expect(find('買う', '韓国で買いましたね', '高級パック韓国で買ったやつ')).toEqual(['買いました', '買った']);
    expect(find('塗った', '直接塗るタイプ')).toEqual(['塗る']);
    expect(find('大きい', 'この大きさが')).toEqual(['大きさ']);
    expect(find('持ち込む', '持ち込めるサイズ', '持ち込みます')).toEqual(['持ち込める', '持ち込みます']);
    expect(find('勉強した', '毎日勉強してます')).toEqual(['勉強してます']);
  });

  it('finds kanji from kana and kana from kanji', () => {
    expect(find('かう', '韓国で買った')).toEqual(['買った']);
    expect(find('ひやけどめ', '日焼け止め。')).toEqual(['日焼け止め']);
    expect(find('忘れる', '名前をわすれました')).toEqual(['わすれました']);
    expect(find('もってくる', '持ってくる時に')).toEqual(['持ってくる']);
    expect(find('ぽーち', '無印のポーチ')).toEqual(['ポーチ']);
    expect(find('きた', '友達が来ました')).toEqual(['来ました']);
  });

  it('matches across cues and forgives a caption typo', () => {
    expect(find('入る', '財布が入って', 'て、全部')).toEqual(['入ってて']);
    expect(find('使い切る', '使い切たんですけど')).toEqual(['使い切']);
  });

  it('does not find words inside other words', () => {
    expect(find('かう', '駅に向かう')).toEqual(['かう']); // as typed, like exact search
    expect(find('買う', '駅に向かう', '食べたかった')).toEqual([]);
    expect(find('取る', 'ミストってことで')).toEqual([]);
    expect(find('着る', '持ってきた', '参加できない')).toEqual([]);
    expect(find('鳴く', '行かなければならない')).toEqual([]);
    expect(find('閉まる', '忘れてしまった')).toEqual([]);
    expect(find('現す', '喜びを表現した')).toEqual([]);
    expect(find('かい', '会社の会議')).toEqual([]);
    expect(find('富む', 'トムは')).toEqual([]);
    expect(find('入る', '全部入れてます')).toEqual([]);
  });

  it('allows a kana word right after a compound or a count', () => {
    expect(find('出来る', '参加できなかった')).toEqual(['できなかった']);
    expect(find('しまう', '忘れてしまった')).toEqual(['しまった']);
    expect(find('掛かる', '1時間かかった')).toEqual(['かかった']);
  });

  it('covers everything exact search finds, and says which matches are exact', () => {
    const text = buildSearchText([{ start: 0, end: 1, text: '買うなら今買った方が。お買い得' }]);
    for (const query of ['買う', '買', 'い得', 'た方', '。']) {
      const loose = findLoose(text, query, expandQuery(query, lexicon));
      for (const e of findExact(text, query)) {
        expect(loose.some((l) => l.exact && l.index <= e.index && l.index + l.length >= e.index + e.length)).toBe(true);
      }
    }
    expect(findLoose(text, '買う', expandQuery('買う', lexicon)).map((r) => [r.exact, r.word])).toEqual([
      [true, '買う'],
      [false, '買う'],
      [false, '買う'],
    ]);
  });

  it('finds grammar words when they are what was asked for', () => {
    for (const word of GRAMMAR_WORDS) expect(expandQuery(word, lexicon).map((w) => w.label)).toContain(word);
    expect(find('する', 'これ愛用してます', 'ポーチにした')).toEqual(['してます', 'した']);
    expect(find('いる', '部屋にいない')).toEqual(['いない']);
    expect(find('しよう', '使用した', '何をしますか')).toEqual(['使用した']);
  });

  it('expands nothing for a lone kana or an unknown word', () => {
    expect(expandQuery('て', lexicon)).toEqual([]);
    expect(expandQuery('ほげふがぴよ', lexicon)).toEqual([]);
    expect(expandQuery('hello', lexicon)).toEqual([]);
    expect(expandQuery('', lexicon)).toEqual([]);
  });

  it('lists usual words first', () => {
    expect(expandQuery('かう', lexicon).map((w) => w.label).slice(0, 2).sort()).toEqual(['買う', '飼う'].sort());
  });
});

describe("checking a card's word against a sentence", () => {
  const uses = (word: string, sentence: string) => containsWord(sentence, word, expandQuery(word, lexicon));

  it.each([
    ['買う', '韓国で買いましたね'],
    ['食べる', 'もう食べちゃった'],
    ['行く', '明日は行けないと思う'],
    ['読む', '本を読んでいる'],
    ['高い', 'そんなに高くなかった'],
    ['勉強する', '毎日勉強してます'],
    ['忘れる', '名前をわすれました'],
    ['気を付ける', '気をつけてください'],
    ['手に入れる', 'やっと手に入れたんだ'],
    ['綺麗', 'きれいな部屋'],
    ['持ち込む', '飲み物を持ち\n込んでもいい'], // split across lines
  ])('%s is in %s', (word, sentence) => expect(uses(word, sentence)).toBe(true));

  it.each([
    ['買う', '駅に向かっています'],
    ['食べる', '昨日は何も飲まなかった'],
    ['着る', '友達がきた'],
    ['高い', '安くて美味しい'],
    ['入る', '全部入れてます'],
    ['ほげふがぴよ', '韓国で買いましたね'], // not in the word list
  ])('%s is not in %s', (word, sentence) => expect(uses(word, sentence)).toBe(false));
});
