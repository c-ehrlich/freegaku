import { describe, expect, it } from 'vitest';
import { inflectedPattern } from '../src/inflect';

const matches = (base: string, cls: string, form: string) =>
  new RegExp(`^(?:${inflectedPattern(base, cls)})$`).test(form);

describe('inflectedPattern', () => {
  it.each([
    ['食べる', 'v1', '食べる 食べます 食べました 食べない 食べなかった 食べて 食べた 食べてる 食べちゃった 食べとく 食べられる 食べさせられた 食べよう 食べれば 食べたい 食べすぎ 食べ'],
    ['買う', 'v5u', '買う 買います 買わない 買った 買って 買ってない 買おう 買えば 買える 買えなかった 買われた 買わせる 買いたかった 買っちゃう 買い'],
    ['書く', 'v5k', '書いた 書いて 書かない 書ける 書こう 書いとく'],
    ['泳ぐ', 'v5g', '泳いだ 泳いで 泳がない 泳いじゃった'],
    ['話す', 'v5s', '話した 話して 話さない 話せる'],
    ['待つ', 'v5t', '待った 待って 待たない 待てない'],
    ['死ぬ', 'v5n', '死んだ 死なない'],
    ['飲む', 'v5m', '飲んだ 飲んでる 飲まなきゃ 飲みながら 飲んどく'],
    ['行く', 'v5k-s', '行った 行って 行かない 行けば'],
    ['来る', 'vk', '来る 来ない 来た 来ました 来られる 来い'],
    ['くる', 'vk', 'くる こない きた きました こられる'],
    ['勉強する', 'vs', '勉強する 勉強した 勉強しない 勉強している 勉強できる 勉強させられた'],
    ['勉強', 'sn', '勉強 勉強した'],
    ['高い', 'adj', '高い 高く 高くない 高かった 高さ 高そう 高ければ'],
    ['いい', 'adj-ix', 'いい よかった よくない'],
  ])('%s (%s)', (base, cls, forms) => {
    for (const form of forms.split(' ')) expect([form, matches(base, cls, form)]).toEqual([form, true]);
  });

  it('rejects forms the class does not have', () => {
    expect(matches('行く', 'v5k-s', '行いた')).toBe(false);
    expect(matches('帰る', 'v5r', '帰た')).toBe(false);
    expect(matches('食べる', 'v1', '食べった')).toBe(false);
  });

  it('accepts a bare stem only where it is distinctive', () => {
    expect(matches('買う', 'v5u', '買い')).toBe(true);
    expect(matches('かう', 'v5u', 'かい')).toBe(false);
    expect(matches('使い切る', 'v5r', '使い切')).toBe(true);
    expect(matches('見る', 'v1', '見')).toBe(false);
  });

  it('leaves out a potential that is a verb of its own', () => {
    expect(matches('入る', 'v5r!', '入れます')).toBe(false);
    expect(matches('入る', 'v5r!', '入らない')).toBe(true);
    expect(matches('書く', 'v5k~', '書ける')).toBe(true);
    expect(matches('かく', 'v5k~', 'かける')).toBe(false);
  });
});
