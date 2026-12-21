import { afterEach, describe, expect, it, vi } from 'vitest';
import { TargetWordMismatchError, checkLastMiningNote } from '../src/lib/anki';

const mapping = {
  model: 'Mining',
  fields: { word: 'Word', sentence: 'Sentence', sentenceAudio: null, image: null, origin: null },
};

/** Anki with one recent note. */
function stubAnki(word: string, sentence = ''): void {
  const note = {
    modelName: 'Mining',
    fields: { Word: { value: word, order: 0 }, Sentence: { value: sentence, order: 1 } },
  };
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const { action } = JSON.parse(init.body) as { action: string };
    return Response.json({ result: action === 'findNotes' ? [7] : [note], error: null });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('checking the target card', () => {
  it('does not look for other forms when the word is there as written', async () => {
    stubAnki('<b>単語</b>');
    const containsWord = vi.fn(async () => false);
    await expect(checkLastMiningNote('この単語は', { mappings: [mapping], containsWord })).resolves.toEqual({
      noteId: 7,
      word: '単語',
    });
    expect(containsWord).not.toHaveBeenCalled();
  });

  it('accepts another form of the word', async () => {
    stubAnki('買う');
    const containsWord = vi.fn(async () => true);
    await expect(checkLastMiningNote('韓国で買いました', { mappings: [mapping], containsWord })).resolves.toEqual({
      noteId: 7,
      word: '買う',
    });
    expect(containsWord).toHaveBeenCalledWith('韓国で買いました', '買う');
  });

  it('reports a sentence without the word in any form', async () => {
    stubAnki('買う');
    await expect(
      checkLastMiningNote('駅に向かう', { mappings: [mapping], containsWord: async () => false }),
    ).rejects.toBeInstanceOf(TargetWordMismatchError);
  });
});
