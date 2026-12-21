import type { SubtitleCue } from './types';

const DEFAULT_FORMAT = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
/** Typeset signs are redrawn frame by frame; gaps up to about a frame are the same line. */
const SAME_LINE_GAP_MS = 50;

/** Advanced SubStation Alpha (.ass) and SubStation Alpha (.ssa): text and timing only. */
export function parseAss(ass: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let inEvents = false;
  let format = DEFAULT_FORMAT;
  for (const line of ass.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const section = /^\s*\[(.+)\]\s*$/.exec(line);
    if (section) {
      inEvents = section[1]!.toLowerCase() === 'events';
      continue;
    }
    if (!inEvents) continue;
    const entry = /^\s*(Format|Dialogue)\s*:\s*(.*)$/i.exec(line);
    if (!entry) continue; // Comment: lines are notes and karaoke templates
    if (entry[1]!.toLowerCase() === 'format') {
      format = entry[2]!.split(',').map((name) => name.trim());
      continue;
    }
    const fields = splitFields(entry[2]!, format.length);
    const field = (name: string): string => fields[format.indexOf(name)] ?? '';
    const start = parseTime(field('Start'));
    const end = parseTime(field('End'));
    const text = assEventText(field('Text'));
    if (start !== null && end !== null && end > start && text) cues.push({ start, end, text });
  }
  return mergeRedraws(cues);
}

/** The visible text of an event: no override tags, no vector drawings. */
export function assEventText(raw: string): string {
  let drawing = false;
  let text = '';
  for (const part of raw.split(/(\{[^}]*\})/)) {
    if (part.startsWith('{') && part.endsWith('}')) {
      for (const [, scale] of part.matchAll(/\\p(\d+)/g)) drawing = Number(scale) > 0;
    } else if (!drawing) {
      text += part;
    }
  }
  return text
    .replace(/\\[Nn]/g, '\n')
    .replace(/\\h/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/** Sorts, and joins events that show the same text back to back or stacked in
 * layers (outline, shadow, frame-by-frame signs) into the one line they look like. */
export function mergeRedraws(cues: SubtitleCue[]): SubtitleCue[] {
  const merged: SubtitleCue[] = [];
  const latest = new Map<string, SubtitleCue>();
  for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
    const previous = latest.get(cue.text);
    if (previous && cue.start <= previous.end + SAME_LINE_GAP_MS) {
      previous.end = Math.max(previous.end, cue.end);
      continue;
    }
    const own = { ...cue };
    latest.set(cue.text, own);
    merged.push(own);
  }
  return merged;
}

/** The last field (the text) may itself contain commas. */
export function splitFields(line: string, count: number): string[] {
  const parts = line.split(',');
  return [...parts.slice(0, count - 1), parts.slice(count - 1).join(',')];
}

function parseTime(value: string): number | null {
  const match = /^\s*(\d+):(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\s*$/.exec(value);
  if (!match) return null;
  const [, h, m, s, fraction = '0'] = match;
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(fraction.padEnd(3, '0'));
}
