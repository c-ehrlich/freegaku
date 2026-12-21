import type { SubtitleCue } from '@migaku2/subtitles';
import { openEmbeddedSubtitles, parseSubtitleFile } from '@migaku2/subtitles/files';
import type { TrackInfo } from '@migaku2/extension/lib/messages';
import { pickTrack, shortLanguage, trackLabel } from './tracks';

interface Track {
  label: string;
  language: string;
  cues: SubtitleCue[];
  /** Added to every cue: loose files are often cut for another release. */
  offsetMs: number;
}

export interface LibraryState {
  tracks: TrackInfo[];
  selected: number;
  cues: SubtitleCue[];
  offsetMs: number;
  /** For the sidebar's status line. */
  status: string | null;
}

/** The subtitle tracks for the open video: inside the file and dropped next to it. */
export class SubtitleLibrary {
  onChange?: (state: LibraryState) => void;
  private embedded: Track[] = [];
  private files: Track[] = [];
  private selected: Track | null = null;
  private status: string | null = null;
  private reading: AbortController | null = null;

  /** Forget everything, for a new video. */
  clear(): void {
    this.reading?.abort();
    this.reading = null;
    this.embedded = [];
    this.files = [];
    this.selected = null;
    this.status = null;
  }

  async addFile(file: File): Promise<void> {
    const cues = parseSubtitleFile(new Uint8Array(await file.arrayBuffer()));
    if (cues.length === 0) throw new Error(`No subtitles found in ${file.name}.`);
    const track: Track = { label: file.name, language: guessLanguage(file.name, cues), cues, offsetMs: 0 };
    this.files.push(track);
    this.selected = track;
    this.emit();
  }

  async readEmbedded(video: File): Promise<void> {
    const reading = new AbortController();
    this.reading = reading;
    const { signal } = reading;
    this.setStatus('Looking for subtitles in the file…');
    try {
      const found = await openEmbeddedSubtitles(video);
      if (signal.aborted) return;
      const text = found?.tracks.filter((track) => track.isText) ?? [];
      if (!found || text.length === 0) {
        this.setStatus(
          found && found.tracks.length > 0
            ? 'The subtitles in this file are images, not text. Drop an .ass, .srt or .vtt file here.'
            : 'No subtitles in this file. Drop an .ass, .srt or .vtt file here.',
        );
        return;
      }
      this.embedded = text.map((track, i) => ({
        label: trackLabel(track, i + 1),
        language: shortLanguage(track.language),
        cues: [],
        offsetMs: 0,
      }));
      this.selected ??= this.embedded[pickTrack(text)]!;
      const fill = (cues: Map<number, SubtitleCue[]>): void =>
        text.forEach((track, i) => (this.embedded[i]!.cues = cues.get(track.id) ?? []));
      this.setStatus('Reading subtitles…');
      fill(
        await found.read({
          signal,
          onProgress: ({ fraction, cues }) => {
            fill(cues());
            this.setStatus(`Reading subtitles, ${Math.floor(fraction * 100)}% of the file…`);
          },
        }),
      );
      this.setStatus(null);
    } catch (e) {
      if (signal.aborted) return;
      console.error('[player] embedded subtitles', e);
      this.setStatus('The subtitles in this file could not be read. Drop an .ass, .srt or .vtt file here.');
    }
  }

  select(index: number): void {
    this.selected = this.all[index] ?? null;
    this.emit();
  }

  setOffset(offsetMs: number): void {
    if (!this.selected) return;
    this.selected.offsetMs = Math.round(offsetMs);
    this.emit();
  }

  get language(): string {
    return this.selected?.language ?? '';
  }

  private get all(): Track[] {
    return [...this.files, ...this.embedded];
  }

  private setStatus(status: string | null): void {
    this.status = status;
    this.emit();
  }

  private emit(): void {
    const { selected } = this;
    const offsetMs = selected?.offsetMs ?? 0;
    this.onChange?.({
      tracks: this.all.map(({ label, language }) => ({ label, languageCode: language, kind: '', url: '' })),
      selected: selected ? this.all.indexOf(selected) : -1,
      cues: shiftCues(selected?.cues ?? [], offsetMs),
      offsetMs,
      // A track that is already complete has nothing to wait for.
      status: selected && this.files.includes(selected) ? null : this.status,
    });
  }
}

export function shiftCues(cues: SubtitleCue[], offsetMs: number): SubtitleCue[] {
  if (offsetMs === 0) return cues;
  return cues
    .map((cue) => ({ ...cue, start: Math.max(0, cue.start + offsetMs), end: cue.end + offsetMs }))
    .filter((cue) => cue.end > 0);
}

/** 'Show.S01E01.ja.srt', or kana in the text. */
export function guessLanguage(fileName: string, cues: SubtitleCue[]): string {
  if (cues.some((cue) => /[ぁ-んァ-ヺ]/.test(cue.text))) return 'ja';
  const code = /[._-]([a-z]{2,3})(?:-[a-z]{2,4})?\.\w+$/i.exec(fileName)?.[1] ?? '';
  return shortLanguage(code);
}
