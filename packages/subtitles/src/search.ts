import type { SubtitleCue } from './types';

/** A transcript flattened into one searchable string, with the way back to cues. */
export interface SearchText {
  /** Width- and case-folded text of every cue. Cues run on, because
   * auto-captions break mid-word; BREAK separates cues that don't belong together. */
  text: string;
  /** Per UTF-16 unit of `text`: the cue it came from, and the source offsets
   * (into cue.text) of the character it came from. */
  cue: number[];
  start: number[];
  end: number[];
}

export interface SearchMatch {
  /** First and last touched cue. */
  from: number;
  to: number;
  /** Character offsets within the first/last touched cue's text. */
  startOffset: number;
  endOffset: number;
}

/** A match as a range of units of SearchText.text. */
export interface TextRange {
  index: number;
  length: number;
}

const BREAK = '\n';
/** A longer silence than this means the next cue is a new utterance. */
const MAX_JOIN_GAP_MS = 1500;

// One character plus the marks that combine with it (が as か + ゛, ｶﾞ).
const CHARACTER = /\s+|[^\s][\p{M}\uFF9E\uFF9F]*/gu;
// Scripts written without spaces, including their punctuation.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\u30FC]/u;

function fold(char: string): string {
  return char.normalize('NFKC').toLowerCase();
}

/** Accumulates folded characters. A space survives only between two characters
 * of scripts that use spaces, so Japanese matches however it was wrapped. */
class Folder {
  readonly out: SearchText = { text: '', cue: [], start: [], end: [] };
  private space: [cue: number, start: number, end: number] | null = null;
  private lastSpaced = false;
  private parts: string[] = [];

  add(text: string, cue: number): void {
    for (const m of text.matchAll(CHARACTER)) {
      const start = m.index;
      const end = start + m[0].length;
      if (/^\s/.test(m[0])) {
        this.space ??= [cue, start, end];
        continue;
      }
      const folded = fold(m[0]);
      const spaced = !UNSPACED.test(folded);
      if (this.space && spaced && this.lastSpaced) this.push(' ', ...this.space);
      this.space = null;
      this.lastSpaced = spaced;
      this.push(folded, cue, start, end);
    }
  }

  /** Between two cues. */
  boundary(nextCue: number, hard: boolean): void {
    if (hard) {
      this.space = null;
      this.lastSpaced = false;
      this.push(BREAK, nextCue, 0, 0);
    } else {
      this.space ??= [nextCue, 0, 0];
    }
  }

  finish(): SearchText {
    this.out.text = this.parts.join('');
    return this.out;
  }

  private push(folded: string, cue: number, start: number, end: number): void {
    this.parts.push(folded);
    for (let i = 0; i < folded.length; i++) {
      this.out.cue.push(cue);
      this.out.start.push(start);
      this.out.end.push(end);
    }
  }
}

export function buildSearchText(cues: readonly SubtitleCue[]): SearchText {
  const folder = new Folder();
  cues.forEach((cue, i) => {
    const prev = cues[i - 1];
    if (prev) folder.boundary(i, cue.start - prev.end > MAX_JOIN_GAP_MS);
    folder.add(cue.text, i);
  });
  return folder.finish();
}

/** Fold a typed query the way buildSearchText folds cues. */
export function foldQuery(query: string): string {
  const folder = new Folder();
  folder.add(query, 0);
  return folder.finish().text;
}

/** Every non-overlapping occurrence of the query, ignoring character width,
 * letter case and line breaks. */
export function findExact(text: SearchText, query: string): TextRange[] {
  const needle = foldQuery(query);
  const ranges: TextRange[] = [];
  if (!needle) return ranges;
  for (let at = text.text.indexOf(needle); at >= 0; at = text.text.indexOf(needle, at + needle.length)) {
    ranges.push({ index: at, length: needle.length });
  }
  return ranges;
}

export function toMatch(text: SearchText, range: TextRange): SearchMatch {
  const last = range.index + range.length - 1;
  return {
    from: text.cue[range.index]!,
    to: text.cue[last]!,
    startOffset: text.start[range.index]!,
    endOffset: text.end[last]!,
  };
}
