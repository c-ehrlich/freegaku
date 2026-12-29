import type { SubtitleCue } from '@migaku2/subtitles';
import { describe, expect, it } from 'vitest';

import { captureTimingForSelection } from '../src/lib/capture-timing';

const cues = (...seconds: Array<[number, number]>): SubtitleCue[] =>
  seconds.map(([start, end]) => ({ start: start * 1000, end: end * 1000, text: 'あいうえお' }));

const timing = (all: SubtitleCue[], from: number, to = from, durationMs = Infinity) =>
  captureTimingForSelection(all, { from, to }, durationMs)!;

const window = (t: ReturnType<typeof timing>) => [t.windowStartMs / 1000, t.windowEndMs / 1000];
const neighbors = (t: ReturnType<typeof timing>) =>
  t.neighborRanges.map((r) => [r.position, r.startMs / 1000, r.endMs / 1000]);

describe('captureTimingForSelection', () => {
  it('reaches through one neighboring line of 5 to 10 seconds, starting on the selection', () => {
    const t = timing(cues([20, 27], [27, 30], [30, 36]), 1);
    expect(window(t)).toEqual([20, 36]);
    expect([t.startMs, t.endMs]).toEqual([27_000, 30_000]);
    expect(t.cueRanges).toEqual([{ startMs: 27_000, endMs: 30_000 }]);
    expect(neighbors(t)).toEqual([[-1, 20, 27], [1, 30, 36]]);
  });

  it('goes only 10 seconds into a long line', () => {
    const t = timing(cues([0, 27], [27, 30], [30, 60]), 1);
    expect(window(t)).toEqual([17, 40]);
    expect(neighbors(t)).toEqual([[-1, 17, 27], [1, 30, 40]]);
  });

  it('adds lines until there are 5 seconds on each side', () => {
    const t = timing(cues([10, 20], [20, 24], [24, 27], [27, 30], [30, 32], [32, 34], [34, 36], [36, 40]), 3);
    expect(window(t)).toEqual([20, 36]);
    expect(neighbors(t)).toEqual([[-2, 20, 24], [-1, 24, 27], [1, 30, 32], [2, 32, 34], [3, 34, 36]]);
  });

  it('counts silence between lines', () => {
    const t = timing(cues([5, 7], [27, 30], [33, 36], [60, 62]), 1);
    expect(window(t)).toEqual([17, 36]);
    expect(neighbors(t)).toEqual([[1, 33, 36]]);
  });

  it('offers 5 seconds past the first and last line, within the video', () => {
    expect(window(timing(cues([27, 30]), 0))).toEqual([22, 35]);
    expect(window(timing(cues([2, 30]), 0, 0, 32_000))).toEqual([0, 31.75]);
    expect(window(timing(cues([2, 30]), 0, 0, 30_000))).toEqual([0, 30]);
    expect(window(timing(cues([2, 30]), 0, 0, NaN))).toEqual([0, 35]);
  });

  it('shows only the part of an overlapping line outside the selection', () => {
    const t = timing(cues([20, 28], [27, 30], [28, 29], [29, 36]), 1);
    expect(neighbors(t)).toEqual([[-1, 20, 27], [2, 30, 36]]);
  });

  it('keeps the handles on a partly selected line', () => {
    const all = cues([20, 27], [30, 35], [35, 40], [40, 46]);
    const t = captureTimingForSelection(all, { from: 1, to: 2, startOffset: 1, endOffset: 4 }, Infinity)!;
    expect([t.startMs, t.endMs]).toEqual([31_000, 39_000]);
    expect(window(t)).toEqual([20, 46]);
  });

  it('returns null for an empty selection', () => {
    expect(captureTimingForSelection([], { from: 0, to: 0 }, Infinity)).toBeNull();
  });
});
