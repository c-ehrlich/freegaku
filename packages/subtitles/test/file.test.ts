import { describe, expect, it } from 'vitest';

import { parseAss } from '../src/ass';
import { decodeSubtitleText, parseSubtitleFile } from '../src/file';
import { parseSrt } from '../src/srt';

const events = (...lines: string[]): string =>
  ['[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...lines].join('\n');

describe('parseSrt', () => {
  it('parses cues and strips markup', () => {
    const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>one</i>\r\ntwo\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n{\\an8}three\r\n';
    expect(parseSrt(srt)).toEqual([
      { start: 1000, end: 2500, text: 'one\ntwo' },
      { start: 3_600_000, end: 3_601_000, text: 'three' },
    ]);
  });

  it('survives missing indexes, dots for commas and blank lines inside a cue', () => {
    const srt = '00:01.5 --> 00:02.5\na\n\nb\n\n00:00:03,000 --> 00:00:04,000\nc';
    expect(parseSrt(srt)).toEqual([
      { start: 1500, end: 2500, text: 'a\nb' },
      { start: 3000, end: 4000, text: 'c' },
    ]);
  });

  it('keeps a line of text that is only a number', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n1984\n\n2\n00:00:03,000 --> 00:00:04,000\n年\n42\n\n3\n00:00:05,000 --> 00:00:06,000\nx';
    expect(parseSrt(srt).map((cue) => cue.text)).toEqual(['1984', '年\n42', 'x']);
  });
});

describe('parseAss', () => {
  it('reads dialogue in the declared field order, commas and all', () => {
    const ass = '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.05,{\\pos(1,2)}a, b\\Nc\\hd\nComment: 0:00:01.00,0:00:02.00,note';
    expect(parseAss(ass)).toEqual([{ start: 1000, end: 2050, text: 'a, b\nc d' }]);
  });

  it('drops vector drawings but keeps text after them', () => {
    const ass = events(
      'Dialogue: 0,0:00:01.00,0:00:02.00,S,,0,0,0,,{\\p1}m 0 0 l 1 1',
      'Dialogue: 0,0:00:03.00,0:00:04.00,S,,0,0,0,,{\\p1}m 0 0{\\p0}看板',
    );
    expect(parseAss(ass)).toEqual([{ start: 3000, end: 4000, text: '看板' }]);
  });

  it('joins layers and frame-by-frame redraws of the same text', () => {
    const ass = events(
      'Dialogue: 1,0:00:01.00,0:00:01.04,S,,0,0,0,,{\\blur1}看板',
      'Dialogue: 0,0:00:01.00,0:00:01.04,S,,0,0,0,,看板',
      'Dialogue: 0,0:00:01.04,0:00:01.08,S,,0,0,0,,看板',
      'Dialogue: 0,0:00:05.00,0:00:06.00,S,,0,0,0,,看板',
    );
    expect(parseAss(ass)).toEqual([
      { start: 1000, end: 1080, text: '看板' },
      { start: 5000, end: 6000, text: '看板' },
    ]);
  });
});

describe('subtitle files', () => {
  const sjis = [0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd]; // こんにちは
  const eucJp = [0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4, 0xcf];

  it('detects Japanese encodings', () => {
    expect(decodeSubtitleText(new Uint8Array(sjis))).toBe('こんにちは');
    expect(decodeSubtitleText(new Uint8Array(eucJp))).toBe('こんにちは');
    expect(decodeSubtitleText(new TextEncoder().encode('こんにちは'))).toBe('こんにちは');
  });

  it('detects UTF-16 with and without a byte order mark', () => {
    const text = '1\n00:00:01,000 --> 00:00:02,000\nはい';
    const le = new Uint8Array(new Uint16Array([...text].map((c) => c.charCodeAt(0))).buffer);
    expect(decodeSubtitleText(le)).toBe(text);
    expect(decodeSubtitleText(new Uint8Array([0xff, 0xfe, ...le]))).toBe(text);
  });

  it('falls back to Western text', () => {
    expect(decodeSubtitleText(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x21]))).toBe('café!');
  });

  it('goes by content', () => {
    const parse = (text: string): string[] =>
      parseSubtitleFile(new TextEncoder().encode(text)).map((cue) => cue.text);
    expect(parse('WEBVTT\n\n00:01.000 --> 00:02.000\nvtt')).toEqual(['vtt']);
    expect(parse('1\n00:00:01,000 --> 00:00:02,000\nsrt')).toEqual(['srt']);
    expect(parse(`[Script Info]\n${events('Dialogue: 0,0:00:01.00,0:00:02.00,S,,0,0,0,,ass')}`)).toEqual(['ass']);
  });
});
