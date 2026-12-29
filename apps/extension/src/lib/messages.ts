import type { LooseWord } from '@migaku2/japanese';
// Shared message types for the MAIN-world <-> isolated-world postMessage channel.
// Each bundle compiles its own copy; only plain-data types cross the boundary.

export const M2_SOURCE = 'm2' as const;
export const M2_4989_CHANNEL = 'freegaku-4989' as const;
/** Versions the relay still answers, replying in the version it was spoken
 * to. v3 pages (no Explain) keep mining while 4989 and the extension update
 * independently. */
export const M2_4989_SUPPORTED_VERSIONS = [3, 4] as const;
export type M24989ProtocolVersion = (typeof M2_4989_SUPPORTED_VERSIONS)[number];

export interface TrackInfo {
  /** Timedtext URL as provided by the player/InnerTube (may already carry pot=). */
  url: string;
  languageCode: string;
  /** 'asr' for auto-generated tracks. */
  kind: '' | 'asr';
  label: string;
}

export interface VideoTracksPayload {
  /** null when the current page is not a video page. */
  videoId: string | null;
  title: string;
  author: string;
  /** YouTube video description (context for explanations). */
  description?: string;
  /** Netflix episode metadata, as label/value pairs for explanations. */
  details?: Array<{ label: string; value: string }>;
  /** Which discovery tier produced the tracks. */
  source: 'player' | 'innertube' | 'netflix' | 'none';
  tracks: TrackInfo[];
  /** ytcfg INNERTUBE_CLIENT_NAME/_VERSION — timedtext wants c= and cver= params. */
  clientName?: string;
  clientVersion?: string;
}

export type M2Message =
  | { source: typeof M2_SOURCE; type: 'tracks'; payload: VideoTracksPayload }
  | { source: typeof M2_SOURCE; type: 'youglish-result'; payload: YouglishResultPayload }
  | { source: typeof M2_SOURCE; type: 'youglish-transcript-fallback'; videoId: string }
  | { source: typeof M2_SOURCE; type: 'refresh' }
  /** Player-sourced caption URL returned an empty body (bad/missing POT) —
   * ask the MAIN world for InnerTube-sourced tracks instead. */
  | { source: typeof M2_SOURCE; type: 'fallback'; videoId: string }
  /** Playback control relayed to the MAIN world (Netflix: only player.seek()
   * is safe — setting video.currentTime breaks the cadmium player). */
  | { source: typeof M2_SOURCE; type: 'control'; action: 'seek' | 'play' | 'pause'; ms?: number };

// --- chrome.runtime messages (content script <-> service worker) ---

export type MineMode = 'update' | 'basic';

export interface MineRequestMessage {
  type: 'm2-mine';
  /** 'update' = enrich last Yomitan-mined MINING note; 'basic' = new Basic note. */
  mode: MineMode;
  /** Front text for mode 'basic' (raw, unescaped). */
  front?: string;
  /** base64 MP3 (no data: prefix) */
  audioBase64: string | null;
  /** base64 JPEG (no data: prefix) */
  imageBase64: string | null;
  /** Raw text of the selected subtitle line(s), unescaped. */
  lines: string[];
  /** Pins the exact note checked before capture; presence authorizes a confirmed mismatch. */
  targetOverride?: TargetOverride;
  video: {
    id: string;
    title: string;
    author: string;
    startSec: number;
    /** Timestamped watch URL for the Origin field (site-specific); '' = none. */
    url: string;
  };
}

export interface TargetOverride {
  noteId: number;
  word: string;
}

export type MineResponse =
  | { ok: true; word: string; noteId?: number }
  | { ok: false; error: string }
  | {
      ok: false;
      code: 'target-word-mismatch';
      error: string;
      target: TargetOverride;
    };

export type TargetCheckResponse =
  | { ok: true; target: TargetOverride }
  | Extract<MineResponse, { ok: false }>;

// --- 4989 web app bridge ---------------------------------------------------

export interface M24989MinePayload {
  mode: MineMode;
  /** Front text for mode 'basic' (raw, unescaped). */
  front?: string;
  /** Full custom-script lines touched by the selection. */
  lines: string[];
  /** Exact selected text, retained for future field mappings. */
  selectedText: string;
  /** Exact note checked before capture; presence authorizes a confirmed mismatch. */
  targetOverride?: TargetOverride;
  capture: {
    startMs: number;
    endMs: number;
    imageMs: number;
  };
  video: MineRequestMessage['video'];
}

export type M24989PageRequest =
  | {
      channel: typeof M2_4989_CHANNEL;
      version: M24989ProtocolVersion;
      source: '4989';
      type: 'probe';
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: M24989ProtocolVersion;
      source: '4989';
      type: 'target-check';
      requestId: string;
      lines: string[];
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: M24989ProtocolVersion;
      source: '4989';
      type: 'mine';
      requestId: string;
      payload: M24989MinePayload;
    }
  // v4 only ↓
  | {
      channel: typeof M2_4989_CHANNEL;
      version: 4;
      source: '4989';
      type: 'explain';
      requestId: string;
      request: ExplainRequest;
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: 4;
      source: '4989';
      type: 'explain-cancel';
      requestId: string;
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: 4;
      source: '4989';
      type: 'open-settings';
    };

export type M24989PageResponse =
  | {
      channel: typeof M2_4989_CHANNEL;
      version: M24989ProtocolVersion;
      source: 'freegaku';
      type: 'ready';
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: M24989ProtocolVersion;
      source: 'freegaku';
      type: 'status';
      requestId: string;
      phase: 'checking-anki' | 'capturing' | 'updating-anki';
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: M24989ProtocolVersion;
      source: 'freegaku';
      type: 'result';
      requestId: string;
      result: MineResponse | TargetCheckResponse | AssistantResult;
    }
  | {
      channel: typeof M2_4989_CHANNEL;
      version: 4;
      source: 'freegaku';
      type: 'explain-delta';
      requestId: string;
      text: string;
    };

// --- Explain (sidebar + 4989) and Summary (sidebar) -------------------------

export interface TranscriptCue {
  text: string;
  startMs: number;
  endMs: number;
}

/** What a site knows about the video playing, apart from its transcript. */
export interface VideoInfo {
  site: 'youtube' | 'netflix' | 'youglish' | '4989' | 'local';
  title: string;
  /** Ordered label/value pairs for the model (Channel, Series, Search term…). */
  details: Array<{ label: string; value: string }>;
  /** Speech-recognition transcript (YouTube auto-captions, Whisper). */
  autoGenerated: boolean;
  /** Transcript language code, '' when unknown. */
  language: string;
}

/** Everything the prompt is built from. Sites send the whole transcript; the
 * extension decides how much of it the model sees. */
export interface ExplainContext extends VideoInfo {
  cues: TranscriptCue[];
  /** Inclusive cue indexes of the selection. */
  from: number;
  to: number;
  selectedText: string;
}

export interface SummaryContext extends VideoInfo {
  /** The whole transcript, or its start when it was cut for length. */
  cues: TranscriptCue[];
  /** End of the last cue sent when the transcript was cut; null = whole. */
  cutAtMs: number | null;
}

export interface AssistantTurn {
  question: string;
  answer: string;
}

export interface ExplainRequest {
  context: ExplainContext;
  /** Earlier question/answer pairs in the same explain panel. */
  history: AssistantTurn[];
  /** '' = no specific question. */
  question: string;
}

export interface SummaryRequest {
  context: SummaryContext;
  /** The summary itself (question '') and earlier follow-ups. */
  history: AssistantTurn[];
  /** '' = write the summary. */
  question: string;
}

/** Shown next to an error, for fixing it. */
export interface HelpLink {
  label: string;
  url: string;
}

export type AssistantResult =
  | { ok: true; text: string; model: string; costUsd: number | null }
  | { ok: false; error: string; code?: 'no-key'; link?: HelpLink };

/** runtime.connect() port name. The client posts one start message; the
 * background streams deltas, posts done, and disconnects. A client disconnect
 * aborts the OpenRouter request. */
export const ASSISTANT_PORT = 'm2-assistant';

export type AssistantPortClientMessage =
  | { type: 'explain'; request: ExplainRequest }
  | { type: 'summarize'; request: SummaryRequest };

export type AssistantPortServerMessage =
  | { type: 'delta'; text: string }
  | { type: 'done'; result: AssistantResult };

export interface M24989RuntimeMineRequest {
  type: 'm2-4989-mine';
  requestId: string;
  payload: M24989MinePayload;
}

export interface M24989RuntimeStatus {
  type: 'm2-4989-status';
  requestId: string;
  phase: Extract<M24989PageResponse, { type: 'status' }>['phase'];
}

export interface M2EmbedCaptureRequest {
  type: 'm2-embed-capture';
  capture: M24989MinePayload['capture'];
  options?: {
    padStartMs?: number;
    padEndMs?: number;
    imageMaxWidth?: number;
    jpegQuality?: number;
    /** false skips the screenshot (audio-only capture). */
    image?: boolean;
  };
}

/** A still frame only, without replaying audio (the editor's copy button). */
export interface M2EmbedFrameRequest {
  type: 'm2-embed-frame';
  timeMs: number;
  options?: { imageMaxWidth?: number };
}

export interface M2EmbedStateRequest {
  type: 'm2-embed-state';
}

export interface M2EmbedControlRequest {
  type: 'm2-embed-control';
  action: 'seek' | 'play' | 'pause';
  ms?: number;
}

export interface M2EmbedTranscriptRequest {
  type: 'm2-embed-transcript';
  videoId: string;
  languageCode?: string;
}

export type M2EmbedRequest =
  | M2EmbedCaptureRequest
  | M2EmbedFrameRequest
  | M2EmbedStateRequest
  | M2EmbedControlRequest
  | M2EmbedTranscriptRequest;

export interface M2EmbedState {
  currentTimeMs: number;
  /** null while the length is unknown. */
  durationMs: number | null;
  paused: boolean;
  videoId: string | null;
}

export interface M2YouglishEmbedRequest {
  type: 'm2-youglish-embed';
  request: M2EmbedRequest;
}

export interface M2TargetCheckRequest {
  type: 'm2-target-check';
  mode: MineMode;
  lines: string[];
  targetOverride?: TargetOverride;
}

export type M2EmbedCaptureResponse =
  | { ok: true; audioBase64: string; imageBase64: string | null; videoId: string | null }
  | { ok: false; error: string };

export type M2EmbedFrameResponse =
  | { ok: true; pngBase64: string; videoId: string | null }
  | { ok: false; error: string };

export type M2EmbedStateResponse =
  | { ok: true; state: M2EmbedState }
  | { ok: false; error: string };

/** Saves an mp3 into Anki's media folder; the editor copies its [sound:] tag. */
export interface M2StoreAudioRequest {
  type: 'm2-store-audio';
  /** base64 MP3 (no data: prefix) */
  audioBase64: string;
  filenameHint: string;
}

export type M2StoreAudioResponse =
  | { ok: true; filename: string }
  | { ok: false; error: string };

export type M2EmbedControlResponse = M2EmbedStateResponse;

export type M2EmbedTranscriptResponse =
  | {
      ok: true;
      videoId: string;
      cues: Array<{ text: string; startMs: number; endMs: number }>;
    }
  | { ok: false; error: string };

export type M2EmbedResponse =
  | M2EmbedCaptureResponse
  | M2EmbedFrameResponse
  | M2EmbedStateResponse
  | M2EmbedControlResponse
  | M2EmbedTranscriptResponse;

export interface YouglishResultPayload {
  index: number;
  total: number;
  query: string;
  text: string;
  videoId: string;
  startMs: number;
  endMs: number;
  title: string;
  cues: Array<{
    text: string;
    startMs: number;
    endMs: number;
  }>;
}

export function isM24989PageRequest(value: unknown): value is M24989PageRequest {
  if (!isRecord(value)) return false;
  if (
    value.channel !== M2_4989_CHANNEL ||
    !M2_4989_SUPPORTED_VERSIONS.includes(value.version as M24989ProtocolVersion) ||
    value.source !== '4989'
  ) {
    return false;
  }
  if (value.type === 'probe') return true;
  if (value.type === 'explain' || value.type === 'explain-cancel' || value.type === 'open-settings') {
    if (value.version !== 4) return false;
    if (value.type === 'open-settings') return true;
    if (typeof value.requestId !== 'string' || value.requestId.length === 0) return false;
    return value.type === 'explain-cancel' || isExplainRequest(value.request);
  }
  if (value.type === 'target-check') {
    return (
      typeof value.requestId === 'string' && value.requestId.length > 0 && isLines(value.lines)
    );
  }
  return (
    value.type === 'mine' &&
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    isM24989MinePayload(value.payload)
  );
}

export function isM24989MinePayload(value: unknown): value is M24989MinePayload {
  if (!isRecord(value) || !isRecord(value.capture) || !isRecord(value.video)) return false;
  return (
    (value.mode === 'update' || value.mode === 'basic') &&
    (value.front === undefined || typeof value.front === 'string') &&
    (value.targetOverride === undefined || isTargetOverride(value.targetOverride)) &&
    isLines(value.lines) &&
    typeof value.selectedText === 'string' &&
    value.selectedText.length <= 50_000 &&
    isCaptureWindow(value.capture) &&
    typeof value.video.id === 'string' &&
    value.video.id.length > 0 &&
    typeof value.video.title === 'string' &&
    typeof value.video.author === 'string' &&
    typeof value.video.startSec === 'number' &&
    Number.isFinite(value.video.startSec) &&
    typeof value.video.url === 'string' &&
    value.video.url.startsWith('https://')
  );
}

export function isExplainRequest(value: unknown): value is ExplainRequest {
  if (!isAssistantRequest(value)) return false;
  const c = value.context;
  return (
    Number.isSafeInteger(c.from) &&
    Number.isSafeInteger(c.to) &&
    (c.from as number) >= 0 &&
    (c.from as number) <= (c.to as number) &&
    (c.to as number) < (c.cues as unknown[]).length &&
    isBoundedString(c.selectedText, 50_000)
  );
}

export function isSummaryRequest(value: unknown): value is SummaryRequest {
  if (!isAssistantRequest(value)) return false;
  const cutAtMs = value.context.cutAtMs;
  return cutAtMs === null || (typeof cutAtMs === 'number' && Number.isFinite(cutAtMs));
}

/** Question, history, video info and transcript: shared by explain and summary. */
function isAssistantRequest(
  value: unknown,
): value is Record<string, unknown> & { context: Record<string, unknown> } {
  if (!isRecord(value) || !isRecord(value.context)) return false;
  const c = value.context;
  return (
    isBoundedString(value.question, 4_000) &&
    Array.isArray(value.history) &&
    value.history.length <= 30 &&
    value.history.every(
      (turn) =>
        isRecord(turn) && isBoundedString(turn.question, 4_000) && isBoundedString(turn.answer, 50_000),
    ) &&
    (c.site === 'youtube' ||
      c.site === 'netflix' ||
      c.site === 'youglish' ||
      c.site === '4989' ||
      c.site === 'local') &&
    isBoundedString(c.title, 1_000) &&
    Array.isArray(c.details) &&
    c.details.length <= 20 &&
    c.details.every(
      (d) => isRecord(d) && isBoundedString(d.label, 100) && isBoundedString(d.value, 10_000),
    ) &&
    typeof c.autoGenerated === 'boolean' &&
    isBoundedString(c.language, 20) &&
    Array.isArray(c.cues) &&
    c.cues.length > 0 &&
    c.cues.length <= 20_000 &&
    c.cues.every(
      (cue) =>
        isRecord(cue) &&
        isBoundedString(cue.text, 10_000) &&
        typeof cue.startMs === 'number' &&
        Number.isFinite(cue.startMs) &&
        typeof cue.endMs === 'number' &&
        Number.isFinite(cue.endMs),
    )
  );
}

export function isM2EmbedRequest(value: unknown): value is M2EmbedRequest {
  if (!isRecord(value)) return false;
  if (value.type === 'm2-embed-state') return true;
  if (value.type === 'm2-embed-transcript') {
    if (typeof value.videoId !== 'string' || !/^[\w-]{11}$/.test(value.videoId)) return false;
    return (
      value.languageCode === undefined ||
      (typeof value.languageCode === 'string' &&
        /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(value.languageCode))
    );
  }
  if (value.type === 'm2-embed-control') {
    if (value.action === 'play' || value.action === 'pause') return value.ms === undefined;
    return (
      value.action === 'seek' &&
      typeof value.ms === 'number' &&
      Number.isFinite(value.ms) &&
      value.ms >= 0 &&
      value.ms <= 86_400_000
    );
  }
  if (value.type === 'm2-embed-frame') {
    if (typeof value.timeMs !== 'number' || !isOptionalNumberInRange(value.timeMs, 0, 86_400_000)) {
      return false;
    }
    if (value.options === undefined) return true;
    return (
      isRecord(value.options) && isOptionalNumberInRange(value.options.imageMaxWidth, 64, 4096)
    );
  }
  if (value.type !== 'm2-embed-capture' || !isCaptureWindow(value.capture)) return false;
  if (value.options === undefined) return true;
  if (!isRecord(value.options)) return false;
  return (
    isOptionalNumberInRange(value.options.padStartMs, 0, 10_000) &&
    isOptionalNumberInRange(value.options.padEndMs, 0, 10_000) &&
    isOptionalNumberInRange(value.options.imageMaxWidth, 64, 4096) &&
    isOptionalNumberInRange(value.options.jpegQuality, 0.1, 1) &&
    (value.options.image === undefined || typeof value.options.image === 'boolean')
  );
}

export function isCaptureWindow(value: unknown): value is M24989MinePayload['capture'] {
  if (!isRecord(value)) return false;
  const { startMs, endMs, imageMs } = value;
  return (
    [startMs, endMs, imageMs].every(
      (time) => typeof time === 'number' && Number.isFinite(time),
    ) &&
    typeof startMs === 'number' &&
    typeof endMs === 'number' &&
    typeof imageMs === 'number' &&
    startMs >= 0 &&
    endMs > startMs &&
    endMs - startMs <= 30_000 &&
    imageMs >= startMs &&
    imageMs <= endMs
  );
}

export function isYouglishResultPayload(value: unknown): value is YouglishResultPayload {
  if (!isRecord(value)) return false;
  return (
    Number.isSafeInteger(value.index) &&
    (value.index as number) > 0 &&
    Number.isSafeInteger(value.total) &&
    (value.total as number) >= (value.index as number) &&
    typeof value.query === 'string' &&
    value.query.length > 0 &&
    value.query.length <= 500 &&
    typeof value.text === 'string' &&
    value.text.length > 0 &&
    value.text.length <= 10_000 &&
    typeof value.videoId === 'string' &&
    /^[\w-]{11}$/.test(value.videoId) &&
    typeof value.startMs === 'number' &&
    typeof value.endMs === 'number' &&
    isCaptureWindow({
      startMs: value.startMs,
      endMs: value.endMs,
      imageMs: value.startMs + (value.endMs - value.startMs) / 2,
    }) &&
    typeof value.title === 'string' &&
    value.title.length <= 1_000 &&
    Array.isArray(value.cues) &&
    value.cues.length > 0 &&
    value.cues.length <= 10_000 &&
    value.cues.every(
      (cue) =>
        isRecord(cue) &&
        typeof cue.text === 'string' &&
        cue.text.length > 0 &&
        cue.text.length <= 10_000 &&
        typeof cue.startMs === 'number' &&
        typeof cue.endMs === 'number' &&
        isCaptureWindow({
          startMs: cue.startMs,
          endMs: cue.endMs,
          imageMs: cue.startMs + (cue.endMs - cue.startMs) / 2,
        }),
    )
  );
}

function isLines(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 50 &&
    value.every((line) => typeof line === 'string' && line.length > 0 && line.length <= 10_000)
  );
}

function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

function isTargetOverride(value: unknown): value is TargetOverride {
  return (
    isRecord(value) &&
    typeof value.noteId === 'number' &&
    Number.isSafeInteger(value.noteId) &&
    value.noteId > 0 &&
    typeof value.word === 'string' &&
    value.word.length > 0 &&
    value.word.length <= 10_000
  );
}

export function isM2Message(data: unknown): data is M2Message {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { source?: unknown }).source === M2_SOURCE
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isOptionalNumberInRange(value: unknown, min: number, max: number): boolean {
  return (
    value === undefined ||
    (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max)
  );
}

// --- Loose search: the background holds the word list -----------------------

/** Ask which words a search query may mean. An empty query just loads the list. */
export interface M2ExpandQueryRequest {
  type: 'm2-expand-query';
  query: string;
}

export type M2ExpandQueryResponse =
  | { ok: true; words: LooseWord[] }
  | { ok: false; error: string };
