import { extension, loadWordList, storage } from './bridge'; // first: provides `browser`
import { Overlay } from '@migaku2/extension/lib/overlay';
import { Sidebar, mostlyJapanese } from '@migaku2/extension/lib/sidebar';
import { showToast } from '@migaku2/extension/lib/toast';
import type { SubtitleCue } from '@migaku2/subtitles';
import { Controls } from './controls';
import { playsNatively, readMedia } from './media';
import type { MediaInfo } from './media';
import { Mining } from './mining';
import { RemuxPlayer, unsupportedVideo } from './remux';
import { SubtitleLibrary } from './subtitle-library';
import { pickTrack } from './tracks';

const TICK_MS = 100;
const SEEK_SEC = 5;
const SUBTITLE_FILE = /\.(?:ass|ssa|srt|vtt)$/i;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const stage = $('stage');
const side = $('side');
const video = $<HTMLVideoElement>('video');
const empty = $('empty');
const notice = $('notice');
const picker = $<HTMLInputElement>('files');

const sidebar = new Sidebar();
const overlay = new Overlay();
const controls = new Controls(stage, video);
const library = new SubtitleLibrary();

let title = '';
let hasVideo = false;
let media: MediaInfo | null = null;
let audioIndex = -1;
let remux: RemuxPlayer | null = null;
let nativeUrl: string | null = null;
/** Counts opened videos, so slow work for an earlier one is dropped. */
let opening = 0;
let cues: SubtitleCue[] = [];
let offsetMs = 0;
let sidebarVisible = storage.get('sidebarVisible') !== false;
let overlayVisible = storage.get('overlayVisible') !== false;
let wasPaused = true;

side.append(sidebar.host);
overlay.mount(stage);
overlay.setEnabled(overlayVisible);
sidebar.setGenerateAvailable(false);

const mining = new Mining(video, sidebar, overlay, () => overlayVisible, () =>
  hasVideo ? { title, cues, media, audio: media?.audio[audioIndex] ?? null } : null,
);

// --- Opening files -----------------------------------------------------------

async function openFiles(files: File[]): Promise<void> {
  const subtitles = files.filter((file) => SUBTITLE_FILE.test(file.name));
  const videos = files.filter((file) => !subtitles.includes(file));
  if (videos.length > 1) showToast(`Opening ${videos[0]!.name}. One video plays at a time.`);
  if (videos[0]) openVideo(videos[0]);
  for (const file of subtitles) {
    await library.addFile(file).catch((e: Error) => showToast(e.message, 'error'));
  }
  layout();
}

function openVideo(file: File): void {
  const id = ++opening;
  // Subtitles dropped before any video belong to this one.
  if (hasVideo) library.clear();
  closeVideo();
  hasVideo = true;
  title = file.name.replace(/\.\w{2,5}$/, '');
  document.title = `${title} | Freegaku Player`;
  layout();
  void library.readEmbedded(file);
  void (async () => {
    const info = await readMedia(file);
    if (id !== opening) return void info?.input.dispose();
    media = info;
    audioIndex = info ? pickTrack(info.audio) : -1;
    controls.setAudioTracks(info?.audio.map((track) => track.label) ?? [], audioIndex);
    if (info && !playsNatively(info, audioIndex)) await playRemuxed(id);
    else playNative(file, id);
  })();
}

function closeVideo(): void {
  notice.hidden = true;
  remux?.dispose();
  remux = null;
  if (nativeUrl) URL.revokeObjectURL(nativeUrl);
  nativeUrl = null;
  media?.input.dispose();
  media = null;
  audioIndex = -1;
  controls.setAudioTracks([], -1);
  video.removeAttribute('src');
  video.load();
}

function playNative(file: File, id: number): void {
  nativeUrl = URL.createObjectURL(file);
  video.src = nativeUrl;
  void video.play().catch(() => {}); // autoplay may be blocked; the button works
  const events = new AbortController();
  video.addEventListener('emptied', () => events.abort(), { once: true });
  video.addEventListener(
    'loadeddata',
    async () => {
      // An undecodable picture isn't an error to the browser: sound just plays.
      if (media?.video && video.videoWidth === 0) {
        fail(unsupportedVideo(await media.video.getCodec()));
      }
    },
    { signal: events.signal },
  );
  video.addEventListener(
    'error',
    () => {
      if (id !== opening) return;
      if (media?.video) void playRemuxed(id);
      else fail('This browser can’t open this file. MP4, MKV, WebM and TS files work best.');
    },
    { signal: events.signal },
  );
}

async function playRemuxed(id: number): Promise<void> {
  const info = media!;
  try {
    const player = await RemuxPlayer.open(video, info, info.audio[audioIndex] ?? null);
    if (id !== opening) return player.dispose();
    remux = player;
    player.onError = (e) => fail(e.message);
    void video.play().catch(() => {});
  } catch (e) {
    if (id === opening) fail(e instanceof Error ? e.message : String(e));
  }
}

function fail(message: string): void {
  video.pause();
  notice.textContent = message;
  notice.hidden = false;
}

async function switchAudio(index: number): Promise<void> {
  if (!media?.audio[index] || index === audioIndex) return;
  audioIndex = index;
  notice.hidden = true;
  if (remux) {
    remux.setAudio(media.audio[index]);
    return;
  }
  const resumeAt = video.currentTime;
  const { paused } = video;
  await playRemuxed(opening);
  video.currentTime = resumeAt;
  if (paused) video.pause();
}

// --- Layout --------------------------------------------------------------------

function layout(): void {
  empty.hidden = hasVideo;
  controls.host.hidden = !hasVideo;
  side.hidden = !sidebarVisible || (!hasVideo && cues.length === 0);
}

function toggleSidebar(): void {
  sidebarVisible = !sidebarVisible;
  sidebar.setVisible(sidebarVisible);
  storage.set('sidebarVisible', sidebarVisible);
  layout();
}

function toggleOverlay(): void {
  overlayVisible = !overlayVisible;
  overlay.setEnabled(overlayVisible);
  storage.set('overlayVisible', overlayVisible);
}

sidebar.setVisible(sidebarVisible);
layout();

// --- Subtitles -----------------------------------------------------------------

library.onChange = (state) => {
  sidebar.setTracks(state.tracks, state.selected);
  sidebar.setStatus(state.status);
  offsetMs = state.offsetMs;
  controls.setOffset(offsetMs, state.cues.length > 0);
  // Setting cues closes an open editor, so only when they changed.
  const changed = state.cues.length !== cues.length || state.cues.some((cue, i) => cue !== cues[i]);
  if (changed) {
    cues = state.cues;
    sidebar.setCues(cues);
    if (mostlyJapanese(cues)) void loadWordList().catch(() => {}); // a search tries again
    sidebar.updateTime(video.currentTime * 1000, false);
    sidebar.recenter();
  }
  layout();
};

controls.onOffset = (ms) => library.setOffset(ms);
controls.onAlign = (direction) => {
  const nowMs = video.currentTime * 1000;
  // The line that just started counts as neither previous nor next.
  const line =
    direction > 0
      ? cues.find((cue) => cue.start > nowMs + 50)
      : cues.findLast((cue) => cue.start < nowMs - 50);
  if (line) library.setOffset(offsetMs + nowMs - line.start);
};

sidebar.onTrackChange = (index) => library.select(index);
sidebar.onSeek = (ms) => {
  if (!hasVideo) return;
  video.currentTime = ms / 1000;
  void video.play().catch(() => {});
};
sidebar.onMine = (request) => {
  if (hasVideo) mining.start(request);
  else showToast('Open the video first, to take the sound and picture from.', 'error');
};
sidebar.videoInfo = () => ({
  site: 'local',
  title,
  details: [],
  autoGenerated: false,
  language: library.language,
});

/** Every line on screen now: dialogue and signs overlap in .ass files. */
function currentText(ms: number): string | null {
  const lines: string[] = [];
  for (const cue of cues) {
    if (cue.start > ms) break;
    if (ms < cue.end) lines.push(cue.text);
  }
  return lines.join('\n') || null;
}

setInterval(() => {
  if (!hasVideo) return;
  const ms = video.currentTime * 1000;
  const playing = !video.paused;
  if (sidebarVisible) {
    sidebar.updateTime(ms, playing);
    if (playing && wasPaused) sidebar.recenter();
  }
  wasPaused = !playing;
  overlay.setText(currentText(ms));
}, TICK_MS);

// --- Input ---------------------------------------------------------------------

const choose = (): void => picker.click();
$('choose').addEventListener('click', choose);
controls.onOpen = choose;
controls.onAudio = (index) => void switchAudio(index);
controls.onToggleSidebar = toggleSidebar;
picker.addEventListener('change', () => {
  void openFiles([...(picker.files ?? [])]);
  picker.value = ''; // choosing the same file again must fire
});

let dragDepth = 0;
const setDragging = (depth: number): void => {
  dragDepth = Math.max(0, depth);
  document.body.classList.toggle('dragging', dragDepth > 0);
};
const isFileDrag = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;
window.addEventListener('dragenter', (e) => isFileDrag(e) && setDragging(dragDepth + 1));
window.addEventListener('dragleave', (e) => isFileDrag(e) && setDragging(dragDepth - 1));
window.addEventListener('dragover', (e) => isFileDrag(e) && e.preventDefault());
window.addEventListener('drop', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault(); // otherwise the browser navigates to the file
  setDragging(0);
  void openFiles([...(e.dataTransfer?.files ?? [])]);
});

function mineCurrentLine(): void {
  const i = sidebar.activeCueIndex;
  if (i >= 0) mining.start({ from: i, to: i, mode: 'update', selText: '', adjust: false });
  else showToast('No active subtitle line to mine.', 'error');
}

function stepLine(direction: 1 | -1): void {
  const i = sidebar.activeCueIndex;
  const cue = cues[Math.max(0, i + direction)];
  if (cue) video.currentTime = cue.start / 1000;
}

const KEYS: Record<string, () => void> = {
  Space: () => controls.togglePlay(),
  KeyF: () => controls.toggleFullscreen(),
  KeyM: () => (video.muted = !video.muted),
  KeyO: choose,
  KeyR: () => {
    const cue = cues[sidebar.activeCueIndex];
    if (cue) sidebar.onSeek?.(cue.start);
  },
  ArrowLeft: () => (video.currentTime = Math.max(0, video.currentTime - SEEK_SEC)),
  ArrowRight: () => (video.currentTime += SEEK_SEC),
  ArrowUp: () => (video.volume = Math.min(1, video.volume + 0.05)),
  ArrowDown: () => (video.volume = Math.max(0, video.volume - 0.05)),
};
const SHIFT_KEYS: Record<string, () => void> = {
  ArrowLeft: () => stepLine(-1),
  ArrowRight: () => stepLine(1),
};

// Captured, and without the typing check below: these also have to work right
// after choosing a track, or from the search box, which keeps its keys to itself.
window.addEventListener(
  'keydown',
  (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    // With the extension, Alt+T and Alt+M arrive as browser commands instead.
    let action: (() => void) | undefined;
    if (e.code === `Key${extension.settings.overlayKey}`) action = toggleOverlay;
    else if (e.code === 'KeyT') action = toggleSidebar;
    else if (e.code === 'KeyM') action = mineCurrentLine;
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  },
  true,
);

window.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (target.closest('textarea, select, input:not([type=range])')) return;
  if (!hasVideo && e.code !== 'KeyO') return;
  if (e.code === 'Space' && target.closest('button')) return; // presses the button
  if (e.repeat && !e.code.startsWith('Arrow')) return;
  const action = (e.shiftKey ? SHIFT_KEYS : KEYS)[e.code];
  if (!action) return;
  e.preventDefault();
  action();
  if (hasVideo) controls.wake();
});

extension.onConnected = () => ($('disconnected').hidden = true);
setTimeout(() => ($('disconnected').hidden = extension.connected), 1000);
extension.onCommand = (command) => {
  if (command === 'm2-toggle-sidebar') toggleSidebar();
  else mineCurrentLine();
};
