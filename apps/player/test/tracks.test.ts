import { describe, expect, it } from 'vitest';

import { guessLanguage, shiftCues } from '../src/subtitle-library';
import { pickTrack, shortLanguage, trackLabel } from '../src/tracks';

const track = (language: string, name = '', isDefault = false, isForced = false) => ({
  language, name, isDefault, isForced,
});

describe('pickTrack', () => {
  it('prefers Japanese over the default track', () => {
    expect(pickTrack([track('eng', 'English', true), track('jpn')])).toBe(1);
    expect(pickTrack([track('en', '', true), track('ja-JP')])).toBe(1);
  });

  it('avoids partial tracks', () => {
    expect(pickTrack([track('eng', 'Signs & Songs', true), track('eng', 'Dialogue')])).toBe(1);
    expect(pickTrack([track('jpn', '', true, true), track('jpn')])).toBe(1);
  });

  it('falls back to the default, then the first', () => {
    expect(pickTrack([track('fre'), track('ger', '', true)])).toBe(1);
    expect(pickTrack([track('fre'), track('ger')])).toBe(0);
    expect(pickTrack([])).toBe(-1);
  });
});

it('labels tracks by language and name', () => {
  expect(trackLabel(track('jpn', 'Commentary'), 1)).toBe('Japanese · Commentary');
  expect(trackLabel(track('jpn', 'Japanese'), 1)).toBe('Japanese');
  expect(trackLabel(track('und'), 2)).toBe('Track 2');
  expect(shortLanguage('eng')).toBe('en');
  expect(shortLanguage('not a language')).toBe('');
});

it('guesses a subtitle file’s language from its text, then its name', () => {
  const cue = (text: string) => [{ start: 0, end: 1, text }];
  expect(guessLanguage('show.srt', cue('はい'))).toBe('ja');
  expect(guessLanguage('show.S01E01.en.srt', cue('yes'))).toBe('en');
  expect(guessLanguage('show.srt', cue('yes'))).toBe('');
});

it('shifts cues and drops those pushed before the start', () => {
  const cues = [{ start: 0, end: 500, text: 'a' }, { start: 800, end: 2000, text: 'b' }];
  expect(shiftCues(cues, -1000)).toEqual([{ start: 0, end: 1000, text: 'b' }]);
  expect(shiftCues(cues, 0)).toBe(cues);
});
