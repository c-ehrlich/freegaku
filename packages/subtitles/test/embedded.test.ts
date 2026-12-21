import { openAsBlob } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { openEmbeddedSubtitles } from '../src/embedded';

// Subtitle-only files: indexed.mkv and text.mp4 from ffmpeg,
// compressed-unindexed.mkv from mkvmerge (--cues -1:none --compression -1:zlib).
const open = async (name: string) =>
  (await openEmbeddedSubtitles(await openAsBlob(new URL(`./fixtures/${name}`, import.meta.url))))!;

const JAPANESE = [
  { start: 1000, end: 2500, text: 'はい、そうです。' },
  { start: 7000, end: 9000, text: '上\n下' },
];
const ENGLISH = [
  { start: 1000, end: 2500, text: 'Yes, it is.' },
  { start: 7000, end: 9000, text: 'Up & down' },
];

describe('openEmbeddedSubtitles', () => {
  it.each(['indexed.mkv', 'compressed-unindexed.mkv'])('reads every track of %s', async (name) => {
    const { tracks, read } = await open(name);
    expect(tracks).toMatchObject([
      { codec: 'S_TEXT/ASS', isText: true, name: 'Full', language: expect.stringMatching(/^ja|^jpn/) },
      { codec: 'S_TEXT/UTF8', isText: true, language: expect.stringMatching(/^en/) },
    ]);
    const cues = await read();
    expect(cues.get(tracks[0]!.id)).toEqual(JAPANESE);
    expect(cues.get(tracks[1]!.id)).toEqual(ENGLISH);
  });

  it('reads MP4 timed text', async () => {
    const { tracks, read } = await open('text.mp4');
    expect(tracks).toMatchObject([{ codec: 'tx3g', isText: true, language: 'eng', name: '' }]);
    expect((await read()).get(tracks[0]!.id)).toEqual(ENGLISH);
  });

  it('stops when aborted', async () => {
    const { read } = await open('compressed-unindexed.mkv');
    await expect(read({ signal: AbortSignal.abort() })).rejects.toThrow();
  });

  it('returns null for other containers', async () => {
    expect(await openEmbeddedSubtitles(new Blob(['RIFF....AVI LIST']))).toBeNull();
    expect(await openEmbeddedSubtitles(new Blob([]))).toBeNull();
  });
});
