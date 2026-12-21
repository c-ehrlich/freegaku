import type { SubtitleCue } from '../types';
import { cleanCueText } from '../webvtt';
import type { EmbeddedSubtitles, EmbeddedTrack } from './index';

// MP4 (.mp4, .m4v, .mov) lists the position of every subtitle sample in its
// header, so no scan is needed. Fragmented files (streaming segments) are not
// covered: their samples aren't in the header.

interface Track extends EmbeddedTrack {
  samples: Sample[];
}

interface Sample {
  offset: number;
  size: number;
  start: number;
  end: number;
}

const PARALLEL_READS = 16;

export async function openMp4(file: Blob): Promise<EmbeddedSubtitles> {
  const moov = await findMoov(file);
  const movieHeader = moov && box(moov, 'mvhd');
  const movieScale = movieHeader ? view(movieHeader).getUint32(movieHeader[0] === 1 ? 20 : 12) : 1;
  const tracks = (moov ? boxes(moov, 'trak') : []).flatMap((trak) => parseTrack(trak, movieScale) ?? []);
  return {
    tracks: tracks.map(({ samples: _samples, ...track }) => track),
    async read({ signal } = {}) {
      const result = new Map<number, SubtitleCue[]>();
      for (const track of tracks.filter((t) => t.isText)) {
        const texts: string[] = [];
        let next = 0;
        const worker = async (): Promise<void> => {
          while (next < track.samples.length) {
            signal?.throwIfAborted();
            const i = next++;
            const { offset, size } = track.samples[i]!;
            texts[i] = sampleText(track.codec, new Uint8Array(await file.slice(offset, offset + size).arrayBuffer()));
          }
        };
        await Promise.all(Array.from({ length: PARALLEL_READS }, worker));
        result.set(
          track.id,
          track.samples
            .map(({ start, end }, i) => ({ start, end, text: texts[i]! }))
            .filter((cue) => cue.text && cue.end > cue.start), // empty samples fill the gaps
        );
      }
      return result;
    },
  };
}

async function findMoov(file: Blob): Promise<Uint8Array | null> {
  for (let at = 0; at + 8 <= file.size; ) {
    const header = view(new Uint8Array(await file.slice(at, at + 16).arrayBuffer()));
    const { size, length } = boxSize(header, 0, file.size - at);
    if (size < length) return null;
    if (header.getUint32(4) === fourcc('moov')) {
      return new Uint8Array(await file.slice(at + length, at + size).arrayBuffer());
    }
    at += size;
  }
  return null;
}

function parseTrack(trak: Uint8Array, movieScale: number): Track | null {
  const header = box(trak, 'tkhd');
  const mdia = box(trak, 'mdia');
  const mediaHeader = mdia && box(mdia, 'mdhd');
  const handler = mdia && box(mdia, 'hdlr');
  const stbl = mdia && box(box(mdia, 'minf') ?? new Uint8Array(), 'stbl');
  if (!header || !mediaHeader || !handler || !stbl) return null;
  if (!['sbtl', 'subt', 'text', 'subp'].includes(ascii(handler, 8))) return null;

  const long = mediaHeader[0] === 1;
  const scale = view(mediaHeader).getUint32(long ? 20 : 12);
  const packed = view(mediaHeader).getUint16(long ? 32 : 20);
  const language = String.fromCharCode(...[10, 5, 0].map((shift) => ((packed >> shift) & 31) + 0x60));
  const description = box(stbl, 'stsd');
  const codec = description ? ascii(description, 12) : '';
  const isText = codec === 'tx3g' || codec === 'text' || codec === 'wvtt';
  return {
    id: view(header).getUint32(header[0] === 1 ? 20 : 12),
    codec,
    isText,
    language: language === 'und' ? '' : language,
    name: handlerName(handler),
    isDefault: (header[3]! & 1) === 1,
    isForced: false,
    samples: isText ? parseSamples(stbl, scale, startDelayMs(trak, movieScale)) : [],
  };
}

function parseSamples(stbl: Uint8Array, scale: number, delayMs: number): Sample[] {
  const times = table(stbl, 'stts', 2);
  const toChunk = table(stbl, 'stsc', 3);
  const longOffsets = box(stbl, 'co64');
  const offsets = longOffsets
    ? table(stbl, 'co64', 2).map(([high, low]) => high! * 2 ** 32 + low!)
    : table(stbl, 'stco', 1).map(([offset]) => offset!);
  const stsz = box(stbl, 'stsz');
  if (!stsz) return [];
  const fixedSize = view(stsz).getUint32(4);
  const count = view(stsz).getUint32(8);
  const sizeOf = (i: number): number => fixedSize || view(stsz).getUint32(12 + i * 4);

  const samples: Sample[] = [];
  let ticks = 0;
  let timeEntry = 0;
  let leftInEntry = times[0]?.[0] ?? 0;
  let run = 0;
  for (let chunk = 0; chunk < offsets.length && samples.length < count; chunk++) {
    while (toChunk[run + 1] && toChunk[run + 1]![0]! <= chunk + 1) run++;
    let offset = offsets[chunk]!;
    for (let i = 0; i < (toChunk[run]?.[1] ?? 0) && samples.length < count; i++) {
      while (leftInEntry === 0 && times[timeEntry + 1]) leftInEntry = times[++timeEntry]![0]!;
      const duration = times[timeEntry]?.[1] ?? 0;
      leftInEntry--;
      const size = sizeOf(samples.length);
      const toMs = (t: number): number => Math.round((t * 1000) / scale + delayMs);
      samples.push({ offset, size, start: toMs(ticks), end: toMs(ticks + duration) });
      offset += size;
      ticks += duration;
    }
  }
  return samples;
}

/** Edit list: a leading empty edit delays the track; a media offset advances it. */
function startDelayMs(trak: Uint8Array, movieScale: number): number {
  const elst = box(box(trak, 'edts') ?? new Uint8Array(), 'elst');
  if (!elst || elst[0] !== 0) return 0;
  const data = view(elst);
  const isEmptyEdit = data.getUint32(4) > 0 && data.getInt32(12) === -1;
  return isEmptyEdit ? (data.getUint32(8) * 1000) / movieScale : 0;
}

function sampleText(codec: string, sample: Uint8Array): string {
  if (codec === 'wvtt') {
    return boxes(sample, 'vttc')
      .map((cue) => cleanCueText(utf8.decode(box(cue, 'payl') ?? new Uint8Array())))
      .filter(Boolean)
      .join('\n');
  }
  if (sample.length < 2) return '';
  const text = sample.subarray(2, 2 + view(sample).getUint16(0));
  const isUtf16 = text[0] === 0xfe && text[1] === 0xff;
  return new TextDecoder(isUtf16 ? 'utf-16be' : 'utf-8').decode(text).replace(/\r\n?/g, '\n').trim();
}

/** Muxers without a real name write a stock one ('SubtitleHandler'). */
function handlerName(handler: Uint8Array): string {
  const name = utf8.decode(handler.subarray(24)).replace(/\0.*$/s, '').trim();
  return /handler/i.test(name) ? '' : name;
}

// --- Boxes -----------------------------------------------------------------

const utf8 = new TextDecoder();

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function ascii(data: Uint8Array, at: number): string {
  return String.fromCharCode(...data.subarray(at, at + 4));
}

function fourcc(type: string): number {
  return [...type].reduce((value, c) => value * 256 + c.charCodeAt(0), 0);
}

function boxSize(data: DataView, at: number, available: number): { size: number; length: number } {
  const size = data.getUint32(at);
  if (size === 1) return { size: Number(data.getBigUint64(at + 8)), length: 16 };
  return { size: size === 0 ? available : size, length: 8 };
}

/** Contents of the direct children of this type. */
function boxes(data: Uint8Array, type: string): Uint8Array[] {
  const found: Uint8Array[] = [];
  for (let at = 0; at + 8 <= data.length; ) {
    const { size, length } = boxSize(view(data), at, data.length - at);
    if (size < length) break;
    if (ascii(data, at + 4) === type) found.push(data.subarray(at + length, at + size));
    at += size;
  }
  return found;
}

function box(data: Uint8Array, type: string): Uint8Array | undefined {
  return boxes(data, type)[0];
}

/** Rows of a sample table: version+flags, count, then uint32 columns. */
function table(stbl: Uint8Array, type: string, columns: number): number[][] {
  const data = box(stbl, type);
  if (!data) return [];
  const v = view(data);
  return Array.from({ length: v.getUint32(4) }, (_, row) =>
    Array.from({ length: columns }, (_, column) => v.getUint32(8 + (row * columns + column) * 4)),
  );
}
