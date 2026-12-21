// Which audio and subtitle track to start with. The player is for learning
// Japanese, so that comes first; otherwise what the file marks as default.

export function isJapanese(language: string): boolean {
  return /^(?:ja|jpn)(?:$|[-_])/i.test(language);
}

/** ISO 639-2 as containers store it → the two-letter codes the sidebar uses. */
export function shortLanguage(language: string): string {
  if (isJapanese(language)) return 'ja';
  try {
    const code = new Intl.Locale(language).language;
    return code === 'und' ? '' : code;
  } catch {
    return '';
  }
}

export function languageLabel(language: string): string {
  const code = shortLanguage(language);
  return (code && new Intl.DisplayNames(['en'], { type: 'language' }).of(code)) || '';
}

/** "Japanese · Signs", "Track 3". */
export function trackLabel(track: { language: string; name: string }, position: number): string {
  const language = languageLabel(track.language);
  const parts = [language, track.name === language ? '' : track.name].filter(Boolean);
  return parts.join(' · ') || `Track ${position}`;
}

export interface Candidate {
  language: string;
  name: string;
  isDefault: boolean;
  isForced?: boolean;
}

/** Index of the track to start with, -1 when there are none. */
export function pickTrack(tracks: Candidate[]): number {
  const score = (track: Candidate): number =>
    (isJapanese(track.language) ? 4 : 0) +
    // Partial tracks: on-screen text, songs, commentary.
    (track.isForced || /\b(?:signs?|songs?|forced|commentary)\b/i.test(track.name) ? 0 : 2) +
    (track.isDefault ? 1 : 0);
  let best = -1;
  tracks.forEach((track, i) => {
    if (best < 0 || score(track) > score(tracks[best]!)) best = i;
  });
  return best;
}
