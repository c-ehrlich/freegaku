import { describe, expect, it } from 'vitest';
import { buildSearchText, findExact, toMatch } from '../src/search';
import type { SubtitleCue } from '../src/types';

/** Back-to-back one-second cues; a number is a silence in ms. */
function cues(...parts: Array<string | number>): SubtitleCue[] {
  const out: SubtitleCue[] = [];
  let t = 0;
  for (const part of parts) {
    if (typeof part === 'number') t += part;
    else out.push({ start: t, end: (t += 1000), text: part });
  }
  return out;
}

/** What each match covers in the original cue text, cues joined by "|". */
function find(transcript: SubtitleCue[], query: string): string[] {
  const text = buildSearchText(transcript);
  return findExact(text, query).map((range) => {
    const m = toMatch(text, range);
    if (m.from === m.to) return transcript[m.from]!.text.slice(m.startOffset, m.endOffset);
    return [
      transcript[m.from]!.text.slice(m.startOffset),
      ...transcript.slice(m.from + 1, m.to).map((c) => c.text),
      transcript[m.to]!.text.slice(0, m.endOffset),
    ].join('|');
  });
}

describe('findExact', () => {
  it('finds every occurrence, without overlaps', () => {
    expect(find(cues('これは無印の香水です', 'これも無印'), '無印')).toEqual(['無印', '無印']);
    expect(find(cues('ははは'), 'はは')).toEqual(['はは']);
  });

  it('keeps kanji, hiragana and katakana apart', () => {
    expect(find(cues('韓国で買いました'), 'かいました')).toEqual([]);
    expect(find(cues('無印のポーチ'), 'ぽーち')).toEqual([]);
  });

  it('ignores width and case, and maps back to the original characters', () => {
    expect(find(cues('今はｶﾞｷﾞのＡＢＣ１２です'), 'ガギのabc12')).toEqual(['ｶﾞｷﾞのＡＢＣ１２']);
    expect(find(cues('タイプCの充電'), 'タイプｃ')).toEqual(['タイプC']);
    // Decomposed dakuten, as macOS file names and some subtitles have it.
    expect(find(cues('か\u3099き'), 'がき')).toEqual(['か\u3099き']);
    // One source character folding to several.
    expect(find(cues('容量は50㍑です'), 'リットル')).toEqual(['㍑']);
  });

  it('matches words broken across cues and lines', () => {
    expect(find(cues('糸ブラシじゃなくてマウス', 'ボシュじゃなくて'), 'マウスボシュ')).toEqual(['マウス|ボシュ']);
    expect(find(cues('一行目の\n続き'), '目の続')).toEqual(['目の\n続']);
    expect(find(cues('あ', 'い', 'う'), 'あいう')).toEqual(['あ|い|う']);
  });

  it('does not join cues across a pause', () => {
    expect(find(cues('行くぞ', 3000, 'はい'), 'ぞはい')).toEqual([]);
    expect(find(cues('行くぞ', 500, 'はい'), 'ぞはい')).toEqual(['ぞ|はい']);
  });

  it('ignores spaces in Japanese but keeps them between Latin words', () => {
    expect(find(cues('えっ　何 それ'), '何それ')).toEqual(['何 それ']);
    expect(find(cues('タイプ C'), 'タイプC')).toEqual(['タイプ C']);
    expect(find(cues('tell them anything'), 'the man')).toEqual([]);
    expect(find(cues('ＡＢＣ　ＤＥＦ'), 'abc def')).toEqual(['ＡＢＣ　ＤＥＦ']);
    expect(find(cues('this is the', 'man I saw'), 'the  man')).toEqual(['the|man']);
  });

  it('finds nothing for an empty query', () => {
    expect(find(cues('これ'), '')).toEqual([]);
    expect(find(cues('これ', 5000, 'それ'), ' 　\n')).toEqual([]);
  });
});
