// Subtitles from files: '@migaku2/subtitles/files'. Apart from the main entry
// because it needs web APIs (Blob, TextDecoder, DecompressionStream).
export { decodeSubtitleText, parseSubtitleFile } from './file';
export { openEmbeddedSubtitles } from './embedded';
export type { EmbeddedSubtitles, EmbeddedTrack, ReadProgress } from './embedded';
