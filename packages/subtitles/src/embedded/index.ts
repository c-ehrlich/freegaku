import type { SubtitleCue } from '../types';
import { openMatroska } from './matroska';
import { openMp4 } from './mp4';

/** A subtitle track stored inside a video file. */
export interface EmbeddedTrack {
  id: number;
  /** Container codec name, e.g. S_TEXT/ASS, S_HDMV/PGS, tx3g. */
  codec: string;
  /** false: pictures of text (Blu-ray, DVD), which would need OCR. */
  isText: boolean;
  /** ISO 639 code as stored ('jpn', 'ja', 'ja-JP'); '' when unknown. */
  language: string;
  name: string;
  isDefault: boolean;
  isForced: boolean;
}

export interface ReadProgress {
  /** 0–1. */
  fraction: number;
  /** Lines found so far, per track. A snapshot: safe to keep. */
  cues: () => Map<number, SubtitleCue[]>;
}

export interface EmbeddedSubtitles {
  tracks: EmbeddedTrack[];
  /** Reads every text track in one pass. Quick when the file indexes its
   * subtitles; otherwise the whole file is read, reporting progress. */
  read(options?: {
    onProgress?: (progress: ReadProgress) => void;
    signal?: AbortSignal;
  }): Promise<Map<number, SubtitleCue[]>>;
}

/** Finds the subtitle tracks inside a video file; null for containers this
 * can't read. Web-standard APIs only (Blob, DecompressionStream). */
export async function openEmbeddedSubtitles(file: Blob): Promise<EmbeddedSubtitles | null> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return await openMatroska(file);
  }
  if (String.fromCharCode(...head.subarray(4, 8)) === 'ftyp') return await openMp4(file);
  return null;
}
