import { Lexicon } from '@migaku2/japanese';

const loading = new Map<string, Promise<Lexicon>>();

/** Load the word list behind loose search (public/lexicon.bin, gzipped), once. */
export function loadLexicon(url: string): Promise<Lexicon> {
  let lexicon = loading.get(url);
  if (!lexicon) {
    lexicon = read(url);
    loading.set(url, lexicon);
    lexicon.catch(() => loading.delete(url)); // let the next search try again
  }
  return lexicon;
}

async function read(url: string): Promise<Lexicon> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error('The word list could not be loaded.');
  const tsv = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Lexicon(await new Response(tsv).text());
}
