import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { InputAudioTrack, InputVideoTrack } from 'mediabunny';
import { trackLabel } from './tracks';
import type { Candidate } from './tracks';

export interface AudioTrack extends Candidate {
  label: string;
  codec: string | null;
  source: InputAudioTrack;
}

/** What's inside a file, independent of whether the browser can play it. */
export interface MediaInfo {
  input: Input;
  video: InputVideoTrack | null;
  audio: AudioTrack[];
  durationSec: number;
  /** Player time 0 in file timestamps: broadcasts (.ts) don't start at zero. */
  offsetSec: number;
  /** The <video> element can open this container. */
  nativeContainer: boolean;
}

/** null when the container isn't one we can read (.avi, .wmv, …). */
export async function readMedia(file: File): Promise<MediaInfo | null> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) return null;
    const format = (await input.getFormat()).name;
    const isTransportStream = /TS|transport/i.test(format);
    const offsetSec = isTransportStream ? await input.getFirstTimestamp() : 0;
    const end = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
    const audio = await Promise.all(
      (await input.getAudioTracks()).map(async (source, i) => {
        const language = await source.getLanguageCode();
        const name = (await source.getName()) ?? '';
        return {
          source,
          language,
          name,
          label: trackLabel({ language, name }, i + 1),
          codec: await source.getCodec(),
          isDefault: (await source.getDisposition()).default,
        };
      }),
    );
    return {
      input,
      video: await input.getPrimaryVideoTrack(),
      audio,
      durationSec: end - offsetSec,
      offsetSec,
      nativeContainer: !isTransportStream,
    };
  } catch (e) {
    console.warn('[player] could not read the container', e);
    input.dispose();
    return null;
  }
}

const NATIVE_AUDIO = new Set(['aac', 'opus', 'mp3', 'vorbis', 'flac']);

/** The <video> element plays the first audio track and offers no way to pick
 * another. It plays a file with an unsupported audio codec silently. */
export function playsNatively(media: MediaInfo, audioIndex: number): boolean {
  if (!media.nativeContainer) return false;
  const track = media.audio[audioIndex];
  if (!track) return true;
  return audioIndex === 0 && (NATIVE_AUDIO.has(track.codec ?? '') || (track.codec ?? '').startsWith('pcm'));
}

const registered = new Map<string, Promise<void>>();

/** Loads the WebAssembly decoder for audio no browser decodes by itself. */
export function prepareDecoder(codec: string | null): Promise<void> {
  const loaders: Record<string, () => Promise<void>> = {
    ac3: async () => (await import('@mediabunny/ac3')).registerAc3Decoder(),
    dts: async () => (await import('@mediabunny/dts')).registerDtsDecoder(),
    truehd: async () => (await import('@mediabunny/truehd')).registerTrueHdDecoder(),
  };
  const key = codec === 'eac3' ? 'ac3' : (codec ?? '');
  const load = loaders[key];
  if (!load) return Promise.resolve();
  let loading = registered.get(key);
  if (!loading) {
    loading = load().catch((e: unknown) => {
      registered.delete(key); // let the next attempt try again
      console.warn('[player] loading the audio decoder failed', e);
      // Offline, or a deploy has replaced the files this page was built with.
      throw new Error('The decoder for this file’s sound couldn’t be loaded. Reload the page and open the file again.');
    });
    registered.set(key, loading);
  }
  return loading;
}
