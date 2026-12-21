import { AudioBufferSink, CanvasSink } from 'mediabunny';
import { prepareDecoder } from './media';
import type { AudioTrack, MediaInfo } from './media';

// Card audio and screenshots straight from the file: no audible replay as on
// YouTube, and playback isn't disturbed.

export async function extractAudio(
  media: MediaInfo,
  track: AudioTrack,
  startMs: number,
  endMs: number,
): Promise<AudioBuffer> {
  await prepareDecoder(track.codec);
  const from = Math.max(0, startMs / 1000) + media.offsetSec;
  const to = Math.min(endMs / 1000, media.durationSec) + media.offsetSec;
  // MP3 stops at 48 kHz.
  const sampleRate = Math.min(await track.source.getSampleRate(), 48_000);
  const context = new OfflineAudioContext(1, Math.ceil((to - from) * sampleRate), sampleRate);
  let found = false;
  for await (const { buffer, timestamp } of new AudioBufferSink(track.source).buffers(from, to)) {
    found = true;
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    const at = timestamp - from;
    node.start(Math.max(0, at), Math.max(0, -at));
  }
  if (!found) throw new Error('There is no sound in this part of the file.');
  return await context.startRendering();
}

export async function extractFrame(
  media: MediaInfo,
  timeMs: number,
  options: { maxWidth: number; type: 'image/jpeg' | 'image/png'; quality?: number },
): Promise<Blob> {
  if (!media.video) throw new Error('This file has no video.');
  const width = Math.min(options.maxWidth, await media.video.getDisplayWidth());
  const frame = await new CanvasSink(media.video, { width }).getCanvas(timeMs / 1000 + media.offsetSec);
  if (!frame) throw new Error('There is no picture at this time.');
  const { canvas } = frame;
  if (canvas instanceof OffscreenCanvas) {
    return await canvas.convertToBlob({ type: options.type, quality: options.quality });
  }
  return await new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The screenshot failed.'))),
      options.type,
      options.quality,
    ),
  );
}
