import { assEventText, mergeRedraws, splitFields } from '../ass';
import { cleanSrtText } from '../srt';
import type { SubtitleCue } from '../types';
import { cleanCueText } from '../webvtt';
import type { EmbeddedSubtitles, EmbeddedTrack } from './index';

// Matroska (.mkv, .webm) keeps each subtitle line in a block next to the video
// it belongs to, spread over the whole file. Muxers usually list those blocks
// in the Cues index, so a multi-GB file needs only a few hundred small reads.
// Without an index entry the only way to find them is to walk every cluster.

const ID = {
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecID: 0x86,
  Name: 0x536e,
  Language: 0x22b59c,
  LanguageBCP47: 0x22b59d,
  FlagDefault: 0x88,
  FlagForced: 0x55aa,
  ContentEncodings: 0x6d80,
  ContentEncoding: 0x6240,
  ContentCompression: 0x5034,
  ContentCompAlgo: 0x4254,
  ContentCompSettings: 0x4255,
  ContentEncryption: 0x5035,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  CueRelativePosition: 0xf0,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  BlockDuration: 0x9b,
  Tags: 0x1254c367,
  Chapters: 0x1043a770,
  Attachments: 0x1941a469,
} as const;

/** Children of the Segment. One of these ends a cluster of unknown size. */
const TOP_LEVEL = new Set<number>([
  ID.SeekHead, ID.Info, ID.Tracks, ID.Cues, ID.Cluster, ID.Tags, ID.Chapters, ID.Attachments,
]);

const SUBTITLE_TRACK = 0x11;
/** Lines per read for tracks whose blocks carry no duration. */
const FALLBACK_DURATION_MS = 5000;
/** Reading straight through beats one request per skipped video block. */
const SCAN_CHUNK = 8 * 1024 * 1024;
const INDEX_CHUNK = 16 * 1024;
const PARALLEL_READS = 16;
const PROGRESS_INTERVAL_MS = 500;

interface Track extends EmbeddedTrack {
  number: number;
  /** Bytes every frame starts with, left out of the file. */
  strippedHeader: Uint8Array;
  zlib: boolean;
}

interface Element {
  id: number;
  /** Offset of the content, after id and size. */
  start: number;
  /** Infinity when the size is unknown (live recordings). */
  end: number;
}

interface Line {
  start: number;
  /** null: until the next line. */
  duration: number | null;
  text: string;
}

export async function openMatroska(file: Blob): Promise<EmbeddedSubtitles> {
  const reader = new Reader(file, 64 * 1024);
  const segment = await findSegment(reader);
  let scale = 1_000_000; // ns per tick
  let tracks: Track[] = [];
  let cuesAt: number | null = null;
  let tracksAt: number | null = null;
  let firstCluster = segment.end;

  const readTracks = async (el: Element): Promise<void> => {
    tracks = parseTracks(await reader.bytes(el.start, el.end));
  };

  for (let at = segment.start; at < segment.end; ) {
    const el = await reader.element(at);
    if (!el) break;
    if (el.id === ID.Cluster) {
      firstCluster = at;
      break;
    }
    if (el.id === ID.SeekHead) {
      for (const seek of children(await reader.bytes(el.start, el.end), ID.Seek)) {
        const id = uint(child(seek, ID.SeekID));
        const position = segment.start + uint(child(seek, ID.SeekPosition));
        if (id === ID.Cues) cuesAt = position;
        else if (id === ID.Tracks) tracksAt = position;
      }
    } else if (el.id === ID.Info) {
      const value = child(await reader.bytes(el.start, el.end), ID.TimestampScale);
      if (value) scale = uint(value);
    } else if (el.id === ID.Tracks) {
      await readTracks(el);
    } else if (el.id === ID.Cues) {
      cuesAt = at;
    }
    at = el.end;
  }
  if (tracks.length === 0 && tracksAt !== null) {
    const el = await reader.element(tracksAt);
    if (el?.id === ID.Tracks) await readTracks(el);
  }

  const toMs = (ticks: number): number => (ticks * scale) / 1_000_000;

  return {
    tracks: tracks.map(({ number: _n, strippedHeader: _h, zlib: _z, ...track }) => track),
    async read({ onProgress, signal } = {}) {
      const wanted = new Map(tracks.filter((t) => t.isText).map((t) => [t.number, t]));
      const lines = new Map<number, Line[]>([...wanted.keys()].map((n) => [n, []]));
      const result = (): Map<number, SubtitleCue[]> =>
        new Map([...wanted.values()].map((t) => [t.id, toCues(t, lines.get(t.number)!)]));
      if (wanted.size === 0) return result();

      let reported = performance.now();
      const report = (fraction: number): void => {
        signal?.throwIfAborted();
        if (performance.now() - reported < PROGRESS_INTERVAL_MS) return;
        reported = performance.now();
        onProgress?.({ fraction, cues: result });
      };
      const add = async (block: Uint8Array, clusterTicks: number, duration: number | null): Promise<void> => {
        const number = vint(block, 0);
        const track = number && wanted.get(number.value);
        if (!track) return;
        const at = number.length;
        const relative = (((block[at]! << 8) | block[at + 1]!) << 16) >> 16; // int16
        const text = await frameText(track, block.subarray(at + 3));
        if (!text) return;
        lines.get(track.number)!.push({
          start: toMs(clusterTicks + relative),
          duration: duration === null ? null : toMs(duration),
          text,
        });
      };

      const indexed = cuesAt === null ? [] : await readIndex(reader, cuesAt, segment.start, wanted);
      const covered = new Set(indexed.map((entry) => entry.track));
      if (covered.size === wanted.size) {
        await readIndexed(file, indexed, add, report);
      } else {
        const scan = new Reader(file, SCAN_CHUNK);
        await scanClusters(scan, firstCluster, segment.end, file.size, wanted, add, report);
      }
      signal?.throwIfAborted();
      return result();
    },
  };
}

type AddBlock = (block: Uint8Array, clusterTicks: number, duration: number | null) => Promise<void>;

async function findSegment(reader: Reader): Promise<Element> {
  for (let at = 0; ; ) {
    const el = await reader.element(at);
    if (!el) throw new Error('Not a readable Matroska file.');
    if (el.id === ID.Segment) return { ...el, end: Math.min(el.end, reader.size) };
    at = el.end;
  }
}

function parseTracks(data: Uint8Array): Track[] {
  return children(data, ID.TrackEntry)
    .filter((entry) => uint(child(entry, ID.TrackType)) === SUBTITLE_TRACK)
    .map((entry) => {
      const codec = string(child(entry, ID.CodecID));
      const encodings = child(entry, ID.ContentEncodings);
      let zlib = false;
      let readable = true;
      let strippedHeader: Uint8Array = new Uint8Array();
      for (const encoding of encodings ? children(encodings, ID.ContentEncoding) : []) {
        const compression = child(encoding, ID.ContentCompression);
        const algorithm = compression ? uint(child(compression, ID.ContentCompAlgo)) : -1;
        if (algorithm === 0) zlib = true;
        else if (algorithm === 3) strippedHeader = child(compression!, ID.ContentCompSettings) ?? strippedHeader;
        else readable = false; // encrypted, or bzlib/lzo which nothing writes
      }
      const number = uint(child(entry, ID.TrackNumber));
      return {
        id: number,
        number,
        codec,
        isText: readable && /^S_TEXT\/(?:UTF8|ASCII|ASS|SSA|WEBVTT)$|^S_(?:ASS|SSA)$/.test(codec),
        // The format's default language is English, for tracks that say nothing.
        language: string(child(entry, ID.LanguageBCP47)) || string(child(entry, ID.Language)) || 'eng',
        name: string(child(entry, ID.Name)),
        isDefault: uint(child(entry, ID.FlagDefault) ?? new Uint8Array([1])) === 1,
        isForced: uint(child(entry, ID.FlagForced)) === 1,
        strippedHeader,
        zlib,
      };
    });
}

interface IndexEntry {
  track: number;
  cluster: number;
  /** Offset of the block within the cluster's content. */
  offset: number;
}

async function readIndex(
  reader: Reader,
  cuesAt: number,
  segmentStart: number,
  wanted: Map<number, Track>,
): Promise<IndexEntry[]> {
  const cues = await reader.element(cuesAt);
  if (cues?.id !== ID.Cues) return [];
  const entries: IndexEntry[] = [];
  for (const point of children(await reader.bytes(cues.start, cues.end), ID.CuePoint)) {
    for (const position of children(point, ID.CueTrackPositions)) {
      const track = uint(child(position, ID.CueTrack));
      if (!wanted.has(track)) continue;
      const offset = child(position, ID.CueRelativePosition);
      if (!offset) return []; // names the cluster only: no better than a scan
      entries.push({
        track,
        cluster: segmentStart + uint(child(position, ID.CueClusterPosition)),
        offset: uint(offset),
      });
    }
  }
  return entries;
}

async function readIndexed(
  file: Blob,
  entries: IndexEntry[],
  add: AddBlock,
  report: (fraction: number) => void,
): Promise<void> {
  const clusters = new Map<number, Promise<{ content: number; ticks: number }>>();
  const readCluster = async (at: number): Promise<{ content: number; ticks: number }> => {
    const reader = new Reader(file, 512);
    const cluster = await reader.element(at);
    if (cluster?.id !== ID.Cluster) throw new Error('The file’s index is damaged.');
    // The timestamp comes first, but a CRC-32 may precede it.
    for (let pos = cluster.start; pos < cluster.end; ) {
      const el = await reader.element(pos);
      if (!el) break;
      if (el.id === ID.Timestamp) {
        return { content: cluster.start, ticks: uint(await reader.bytes(el.start, el.end)) };
      }
      pos = el.end;
    }
    throw new Error('A cluster has no timestamp.');
  };

  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < entries.length) {
      const { cluster, offset } = entries[next++]!;
      if (!clusters.has(cluster)) clusters.set(cluster, readCluster(cluster));
      const { content, ticks } = await clusters.get(cluster)!;
      const reader = new Reader(file, INDEX_CHUNK);
      const el = await reader.element(content + offset);
      if (el) await readBlockElement(reader, el, ticks, null, add);
      report(next / entries.length);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_READS }, worker));
}

async function scanClusters(
  reader: Reader,
  from: number,
  end: number,
  size: number,
  wanted: Map<number, Track>,
  add: AddBlock,
  report: (fraction: number) => void,
): Promise<void> {
  let at = from;
  while (at < end) {
    const el = await reader.element(at);
    if (!el) break;
    if (el.id !== ID.Cluster) {
      at = el.end;
      continue;
    }
    let ticks = 0;
    let pos = el.start;
    const clusterEnd = Math.min(el.end, end);
    while (pos < clusterEnd) {
      const item = await reader.element(pos);
      if (!item || (el.end === Infinity && TOP_LEVEL.has(item.id))) break;
      if (item.id === ID.Timestamp) ticks = uint(await reader.bytes(item.start, item.end));
      else await readBlockElement(reader, item, ticks, wanted, add);
      pos = item.end;
    }
    if (pos <= at) break;
    at = pos;
    report(at / size);
  }
}

/** SimpleBlock or BlockGroup. `wanted` lets a scan skip other tracks unread. */
async function readBlockElement(
  reader: Reader,
  el: Element,
  clusterTicks: number,
  wanted: Map<number, Track> | null,
  add: AddBlock,
): Promise<void> {
  const isWanted = async (blockAt: number): Promise<boolean> => {
    if (!wanted) return true;
    const number = vint(await reader.bytes(blockAt, Math.min(blockAt + 8, reader.size)), 0);
    return number !== null && wanted.has(number.value);
  };
  if (el.id === ID.SimpleBlock) {
    if (await isWanted(el.start)) await add(await reader.bytes(el.start, el.end), clusterTicks, null);
    return;
  }
  if (el.id !== ID.BlockGroup) return;
  let block: Element | null = null;
  let duration: number | null = null;
  for (let pos = el.start; pos < el.end; ) {
    const item = await reader.element(pos);
    if (!item) break;
    if (item.id === ID.Block) {
      if (!(await isWanted(item.start))) return;
      block = item;
    } else if (item.id === ID.BlockDuration) {
      duration = uint(await reader.bytes(item.start, item.end));
    }
    pos = item.end;
  }
  if (block) await add(await reader.bytes(block.start, block.end), clusterTicks, duration);
}

async function frameText(track: Track, frame: Uint8Array): Promise<string> {
  let data: Uint8Array = frame;
  if (track.zlib) {
    const stream = new Blob([frame as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    data = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  let raw = utf8.decode(data);
  if (track.strippedHeader.length > 0) raw = utf8.decode(track.strippedHeader) + raw;
  raw = raw.replace(/\0+$/, '');
  if (/ASS|SSA/.test(track.codec)) {
    // ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
    return assEventText(splitFields(raw, 9)[8] ?? '');
  }
  return track.codec === 'S_TEXT/WEBVTT' ? cleanCueText(raw) : cleanSrtText(raw);
}

function toCues(track: Track, lines: Line[]): SubtitleCue[] {
  const sorted = [...lines].sort((a, b) => a.start - b.start);
  const cues = sorted.map((line, i) => ({
    start: Math.round(line.start),
    end: Math.round(
      line.start + (line.duration ?? Math.min(FALLBACK_DURATION_MS, (sorted[i + 1]?.start ?? Infinity) - line.start)),
    ),
    text: line.text,
  }));
  const visible = cues.filter((cue) => cue.end > cue.start);
  return /ASS|SSA/.test(track.codec) ? mergeRedraws(visible) : visible;
}

// --- EBML ------------------------------------------------------------------

const utf8 = new TextDecoder();

/** Reads a file through one buffered window. */
class Reader {
  readonly size: number;
  private window: Uint8Array = new Uint8Array();
  private windowStart = 0;

  constructor(
    private readonly file: Blob,
    private readonly chunk: number,
  ) {
    this.size = file.size;
  }

  async bytes(start: number, end: number): Promise<Uint8Array> {
    if (start < this.windowStart || end > this.windowStart + this.window.length) {
      const to = Math.min(this.size, Math.max(end, start + this.chunk));
      this.window = new Uint8Array(await this.file.slice(start, to).arrayBuffer());
      this.windowStart = start;
    }
    return this.window.subarray(start - this.windowStart, end - this.windowStart);
  }

  /** The element whose header starts at `at`; null at the end of the file. */
  async element(at: number): Promise<Element | null> {
    if (at >= this.size) return null;
    const header = parseHeader(await this.bytes(at, Math.min(at + 12, this.size)), 0);
    return header && { id: header.id, start: at + header.length, end: at + header.length + header.size };
  }
}

function parseHeader(data: Uint8Array, at: number): { id: number; size: number; length: number } | null {
  const id = vint(data, at, true);
  if (!id) return null;
  const size = vint(data, at + id.length);
  if (!size) return null;
  return { id: id.value, size: size.value, length: id.length + size.length };
}

/** Variable-length integer. IDs keep the length marker bit; an all-ones size
 * means unknown and reads as Infinity. */
function vint(data: Uint8Array, at: number, keepMarker = false): { value: number; length: number } | null {
  const first = data[at];
  if (!first) return null; // missing, or 0: longer than 8 bytes
  const length = Math.clz32(first) - 23;
  if (at + length > data.length) return null;
  const mask = 0xff >> length;
  let value = keepMarker ? first : first & mask;
  let allOnes = (first & mask) === mask;
  for (let i = 1; i < length; i++) {
    const byte = data[at + i]!;
    value = value * 256 + byte;
    allOnes &&= byte === 0xff;
  }
  return { value: allOnes && !keepMarker ? Infinity : value, length };
}

/** Contents of the direct children with this id. */
function children(data: Uint8Array, id: number): Uint8Array[] {
  const found: Uint8Array[] = [];
  for (let at = 0; at < data.length; ) {
    const header = parseHeader(data, at);
    if (!header) break;
    const start = at + header.length;
    if (header.id === id) found.push(data.subarray(start, start + header.size));
    at = start + header.size;
  }
  return found;
}

function child(data: Uint8Array, id: number): Uint8Array | undefined {
  return children(data, id)[0];
}

function uint(data: Uint8Array | undefined): number {
  return (data ?? new Uint8Array()).reduce((value, byte) => value * 256 + byte, 0);
}

function string(data: Uint8Array | undefined): string {
  return utf8.decode(data ?? new Uint8Array()).replace(/\0+$/, '');
}
