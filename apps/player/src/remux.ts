import {
  AudioSampleSink,
  AudioSampleSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
} from 'mediabunny';
import type { InputVideoTrack } from 'mediabunny';
import { prepareDecoder } from './media';
import type { AudioTrack, MediaInfo } from './media';

// Plays what the <video> element can't open by itself: a second audio track,
// AC-3/DTS sound, a container it doesn't know. The video is copied untouched
// into MP4 fragments, a little ahead of playback, and fed to Media Source
// Extensions together with the chosen audio (converted to Opus if needed).

const AHEAD_SEC = 20;
const BEHIND_SEC = 20;
/** MSE takes these inside MP4 as they are. */
const COPIED_AUDIO = new Set(['aac', 'opus', 'flac', 'mp3']);

export class RemuxPlayer {
  onError?: (error: Error) => void;
  private readonly mediaSource = new MediaSource();
  private readonly url = URL.createObjectURL(this.mediaSource);
  private buffer: SourceBuffer | null = null;
  private run: { abort: AbortController; done: Promise<void> } | null = null;
  private restarts: Promise<void> = Promise.resolve();
  private disposed = false;

  private constructor(
    private readonly element: HTMLVideoElement,
    private readonly media: MediaInfo,
    private readonly video: InputVideoTrack,
    private audio: AudioTrack | null,
  ) {}

  /** Throws when the browser can't decode the video itself. */
  static async open(element: HTMLVideoElement, media: MediaInfo, audio: AudioTrack | null): Promise<RemuxPlayer> {
    if (!media.video) throw new Error('This file has no video to play.');
    const player = new RemuxPlayer(element, media, media.video, audio);
    const mime = await player.mimeType();
    if (!MediaSource.isTypeSupported(mime)) {
      player.dispose();
      throw new Error(unsupportedVideo(await media.video.getCodec()));
    }
    const opened = new Promise((resolve) =>
      player.mediaSource.addEventListener('sourceopen', resolve, { once: true }),
    );
    element.src = player.url;
    await opened;
    player.mediaSource.duration = media.durationSec;
    player.buffer = player.mediaSource.addSourceBuffer(mime);
    element.addEventListener('seeking', player.onSeeking);
    player.restart();
    return player;
  }

  setAudio(audio: AudioTrack): void {
    this.audio = audio;
    this.restart();
  }

  dispose(): void {
    this.disposed = true;
    this.element.removeEventListener('seeking', this.onSeeking);
    this.run?.abort.abort();
    URL.revokeObjectURL(this.url);
  }

  private readonly onSeeking = (): void => {
    if (!this.isBuffered(this.element.currentTime)) this.restart();
  };

  private isBuffered(timeSec: number): boolean {
    const { buffered } = this.element;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= timeSec && timeSec < buffered.end(i) - 0.1) return true;
    }
    return false;
  }

  /** Drops what is buffered and starts over from the current position. */
  private restart(): void {
    this.run?.abort.abort();
    this.restarts = this.restarts.then(async () => {
      await this.run?.done;
      if (this.disposed) return;
      const abort = new AbortController();
      const done = this.pump(abort.signal).catch((e: unknown) => {
        if (abort.signal.aborted) return;
        console.error('[player] remux failed', e);
        this.onError?.(e instanceof Error ? e : new Error(String(e)));
      });
      this.run = { abort, done };
    });
  }

  private async pump(signal: AbortSignal): Promise<void> {
    const buffer = this.buffer!;
    const { audio, media } = this;
    if (this.mediaSource.readyState === 'open') buffer.abort();
    buffer.changeType(await this.mimeType());
    await remove(buffer, 0, Infinity);
    buffer.timestampOffset = -media.offsetSec;

    const videoPackets = new EncodedPacketSink(this.video);
    const from = this.element.currentTime + media.offsetSec;
    const firstPacket = (await videoPackets.getKeyPacket(from)) ?? (await videoPackets.getFirstKeyPacket());
    if (!firstPacket) throw new Error('This file has no playable video.');

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 0.5 }),
      target: new StreamTarget(
        new WritableStream({ write: ({ data }) => this.append(data, signal) }),
      ),
    });
    const videoSource = new EncodedVideoPacketSource((await this.video.getCodec())!);
    output.addVideoTrack(videoSource);
    const audioFeed = audio && (await openAudio(audio, firstPacket.timestamp));
    if (audioFeed) output.addAudioTrack(audioFeed.source);

    try {
      await output.start();
      const decoderConfig = (await this.video.getDecoderConfig()) ?? undefined;
      let audioTime = audioFeed ? await audioFeed.next() : null;
      for await (const packet of videoPackets.packets(firstPacket)) {
        while (audioTime !== null && audioTime <= packet.timestamp) audioTime = await audioFeed!.next();
        await videoSource.add(packet, { decoderConfig });
        await this.waitForRoom(packet.timestamp - media.offsetSec, signal);
      }
      while (audioTime !== null) {
        audioTime = await audioFeed!.next();
        signal.throwIfAborted();
      }
      await output.finalize();
      signal.throwIfAborted();
      if (this.mediaSource.readyState === 'open') this.mediaSource.endOfStream();
    } finally {
      await audioFeed?.close();
      if (signal.aborted) await output.cancel().catch(() => {});
    }
  }

  private async waitForRoom(timeSec: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    while (timeSec > this.element.currentTime + AHEAD_SEC) {
      await sleep(200);
      signal.throwIfAborted();
    }
  }

  private async append(data: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<void> {
    const buffer = this.buffer!;
    let keep = BEHIND_SEC;
    for (;;) {
      signal.throwIfAborted();
      const start = buffer.buffered.length > 0 ? buffer.buffered.start(0) : Infinity;
      if (start < this.element.currentTime - keep * 1.5) await remove(buffer, 0, this.element.currentTime - keep);
      try {
        const updated = settled(buffer);
        buffer.appendBuffer(data);
        await updated;
        return;
      } catch (e) {
        // Very high bitrates fill the browser's quota before our own limits.
        if (!(e instanceof DOMException && e.name === 'QuotaExceededError')) throw e;
        keep = 2;
        await sleep(300);
      }
    }
  }

  private async mimeType(): Promise<string> {
    const video = await this.video.getCodecParameterString();
    const audio = this.audio && (isCopied(this.audio) ? await this.audio.source.getCodecParameterString() : 'opus');
    return `video/mp4; codecs="${[video, audio].filter(Boolean).join(', ')}"`;
  }
}

export function unsupportedVideo(codec: string | null): string {
  const names: Record<string, string> = { hevc: 'HEVC (H.265)', avc: 'H.264', av1: 'AV1', vp9: 'VP9', prores: 'ProRes' };
  const name = names[codec ?? ''] ?? 'format';
  return (
    `This browser can’t decode the ${name} video in this file. ` +
    (codec === 'hevc'
      ? 'Chrome plays HEVC only when the graphics card and driver support it.'
      : 'Converting the file to H.264 will make it play.')
  );
}

function isCopied(audio: AudioTrack): boolean {
  return COPIED_AUDIO.has(audio.codec ?? '');
}

interface AudioFeed {
  source: EncodedAudioPacketSource | AudioSampleSource;
  /** Adds the next piece; resolves to its time, or null at the end. */
  next(): Promise<number | null>;
  close(): Promise<void>;
}

async function openAudio(audio: AudioTrack, fromSec: number): Promise<AudioFeed> {
  if (isCopied(audio)) {
    const sink = new EncodedPacketSink(audio.source);
    const first = (await sink.getPacket(fromSec)) ?? (await sink.getFirstPacket());
    const packets = first ? sink.packets(first) : null;
    const source = new EncodedAudioPacketSource(audio.source.codec!);
    const decoderConfig = (await audio.source.getDecoderConfig()) ?? undefined;
    return {
      source,
      async next() {
        const { value: packet } = (await packets?.next()) ?? {};
        if (!packet) return null;
        await source.add(packet, { decoderConfig });
        return packet.timestamp;
      },
      close: async () => void (await packets?.return()),
    };
  }
  await prepareDecoder(audio.codec);
  if (!(await audio.source.canDecode())) {
    throw new Error(`The ${(audio.codec ?? 'unknown').toUpperCase()} audio in this file can’t be decoded.`);
  }
  const samples = new AudioSampleSink(audio.source).samples(fromSec);
  const source = new AudioSampleSource({
    codec: 'opus',
    bitrate: 192_000,
    transform: { numberOfChannels: 2, sampleRate: 48_000 },
  });
  return {
    source,
    async next() {
      const { value: sample } = await samples.next();
      if (!sample) return null;
      const { timestamp } = sample;
      await source.add(sample);
      sample.close();
      return timestamp;
    },
    close: async () => void (await samples.return()),
  };
}

async function remove(buffer: SourceBuffer, from: number, to: number): Promise<void> {
  const updated = settled(buffer);
  buffer.remove(from, to);
  await updated;
}

function settled(buffer: SourceBuffer): Promise<void> {
  return new Promise((resolve) => buffer.addEventListener('updateend', () => resolve(), { once: true }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
