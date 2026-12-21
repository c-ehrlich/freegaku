import type { SubtitleCue } from './types';
import { cleanCueText } from './webvtt';

// Real files bend the format: '.' for ',', missing hours, missing indexes,
// blank lines inside a cue. So cues are found by their timing lines, not by
// splitting on blank lines.
const TIMING_RE =
  /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?/;

export function parseSrt(srt: string): SubtitleCue[] {
  const lines = srt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues: SubtitleCue[] = [];
  let timing: { start: number; end: number } | null = null;
  let body: string[] = [];

  const flush = (): void => {
    if (!timing) return;
    const text = cleanSrtText(body.join('\n'));
    if (text && timing.end > timing.start) cues.push({ ...timing, text });
  };

  for (const line of lines) {
    const match = TIMING_RE.exec(line);
    if (!match) {
      body.push(line);
      continue;
    }
    // The lines just before a timing line are the next cue's index, not text.
    while (body.length > 0 && body.at(-1)!.trim() === '') body.pop();
    if (/^\s*\d+\s*$/.test(body.at(-1) ?? '') && (body.length === 1 || body.at(-2)!.trim() === '')) {
      body.pop();
    }
    flush();
    body = [];
    timing = {
      start: toMs(match[1], match[2], match[3], match[4]),
      end: toMs(match[5], match[6], match[7], match[8]),
    };
  }
  flush();
  return cues.sort((a, b) => a.start - b.start);
}

/** Text of one SubRip cue: HTML-ish tags plus the {\an8} that ASS converters leave. */
export function cleanSrtText(text: string): string {
  return cleanCueText(text.replace(/\{\\[^}]*\}/g, ''));
}

function toMs(h?: string, m?: string, s?: string, fraction?: string): number {
  return (
    ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 +
    Number((fraction ?? '0').padEnd(3, '0'))
  );
}
