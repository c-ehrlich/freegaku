import type { SubtitleCue, WordTiming } from '@migaku2/subtitles';

/** How far past the selection the handles can go: whole neighbouring lines
 * until there is at least the minimum, but never beyond the maximum. */
const MIN_REACH_MS = 5_000;
const MAX_REACH_MS = 10_000;
/** Playing right up to the end of a video can make the site start the next one. */
const VIDEO_END_MARGIN_MS = 250;

/** Selected cues by inclusive index, with character offsets into the outer two. */
export interface CueSelection {
  from: number;
  to: number;
  startOffset?: number;
  endOffset?: number;
}

export interface TimeRange {
  startMs: number;
  endMs: number;
}

/** An unselected line next to the selection: -1 is the line before it, 1 the
 * line after, -2 the one before that, and so on. */
export interface NeighborRange extends TimeRange {
  position: number;
}

export interface CaptureTiming {
  windowStartMs: number;
  windowEndMs: number;
  startMs: number;
  endMs: number;
  imageMs: number;
  cueRanges: TimeRange[];
  neighborRanges: NeighborRange[];
}

/**
 * Build the local editor window and smart initial handles for touched cues.
 * The handles start on the selection; the window reaches into the neighbouring
 * lines because subtitles are often slightly out of sync with the audio.
 */
export function captureTimingForSelection(
  cues: SubtitleCue[],
  selection: CueSelection,
  /** NaN or Infinity when unknown, as in HTMLMediaElement.duration. */
  videoDurationMs: number,
): CaptureTiming | null {
  const selected = cues.slice(selection.from, selection.to + 1);
  const first = selected[0];
  const last = selected.at(-1);
  if (!first || !last) return null;

  let startMs = selectionBoundary(first, selection.startOffset, 'start');
  let endMs = selectionBoundary(last, selection.endOffset, 'end');
  if (endMs - startMs < 250) {
    const midpoint = startMs + (endMs - startMs) / 2;
    startMs = Math.max(first.start, midpoint - 125);
    endMs = Math.min(last.end, startMs + 250);
    startMs = Math.max(first.start, endMs - 250);
  }

  const before = cues.slice(0, selection.from).reverse();
  const after = cues.slice(selection.to + 1);
  const windowStartMs = Math.max(0, first.start - reach(before, (cue) => first.start - cue.start));
  const videoEndMs = Number.isFinite(videoDurationMs)
    ? videoDurationMs - VIDEO_END_MARGIN_MS
    : Infinity;
  const windowEndMs = Math.max(
    last.end,
    Math.min(videoEndMs, last.end + reach(after, (cue) => cue.end - last.end)),
  );

  return {
    windowStartMs,
    windowEndMs,
    startMs,
    endMs,
    imageMs: startMs + (endMs - startMs) / 2,
    cueRanges: selected.map((cue) => ({ startMs: cue.start, endMs: cue.end })),
    neighborRanges: [
      ...neighborsWithin(before, windowStartMs, first.start, -1).reverse(),
      ...neighborsWithin(after, last.end, windowEndMs, 1),
    ],
  };
}

/** `cues` run outwards from the selection; `distance` is to a cue's far edge. */
function reach(cues: SubtitleCue[], distance: (cue: SubtitleCue) => number): number {
  for (const cue of cues) {
    const ms = distance(cue);
    if (ms >= MIN_REACH_MS) return Math.min(ms, MAX_REACH_MS);
  }
  return MIN_REACH_MS;
}

/** The parts of the outward-running `cues` that fall inside the given range. */
function neighborsWithin(
  cues: SubtitleCue[],
  fromMs: number,
  toMs: number,
  direction: -1 | 1,
): NeighborRange[] {
  const ranges: NeighborRange[] = [];
  for (const [index, cue] of cues.entries()) {
    if (direction === 1 ? cue.start >= toMs : cue.end <= fromMs) break;
    const startMs = Math.max(fromMs, cue.start);
    const endMs = Math.min(toMs, cue.end);
    if (endMs > startMs) ranges.push({ startMs, endMs, position: (index + 1) * direction });
  }
  return ranges;
}

function selectionBoundary(
  cue: SubtitleCue,
  offset: number | undefined,
  edge: 'start' | 'end',
): number {
  const timed = wordBoundary(cue, offset, edge);
  if (timed !== null) return timed;
  if (offset === undefined || cue.text.length === 0) {
    return edge === 'start' ? cue.start : cue.end;
  }
  const ratio = Math.min(1, Math.max(0, offset / cue.text.length));
  return cue.start + (cue.end - cue.start) * ratio;
}

function wordBoundary(
  cue: SubtitleCue,
  offset: number | undefined,
  edge: 'start' | 'end',
): number | null {
  if (offset === undefined || !cue.words || cue.words.length === 0) return null;
  const rawText = cue.words.map((word) => word.text).join('');
  const leadingTrim = rawText.length - rawText.trimStart().length;
  const rawOffset = Math.max(leadingTrim, Math.min(rawText.length, offset + leadingTrim));
  let cursor = 0;
  let previous: WordTiming | undefined;

  for (const word of cue.words) {
    const wordStart = cursor;
    cursor += word.text.length;
    if (
      rawOffset < cursor ||
      (edge === 'end' && rawOffset === cursor) ||
      (edge === 'start' && rawOffset === wordStart)
    ) {
      return edge === 'start' ? word.start : word.end;
    }
    previous = word;
  }

  return previous ? (edge === 'start' ? previous.start : previous.end) : null;
}
