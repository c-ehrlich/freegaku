import { base64ToBlob } from './blob';
import { M2_SOURCE } from './messages';

// Netflix capture. DRM means captureSpan()'s approach fails twice over:
// captureStream() yields silent tracks on EME media, and canvas drawImage is
// black. Instead: audio via tabCapture (service worker + offscreen document,
// taps the decoded tab output) and screenshot via captureVisibleTab cropped
// to the video rect. Seeking must go through Netflix's player API (relayed
// to the MAIN world) — setting video.currentTime corrupts the player.

export interface NetflixCaptureOptions {
  padStartMs?: number;
  padEndMs?: number;
  /** Explicit screenshot time; defaults to the final audio range midpoint. */
  imageTimeMs?: number;
  imageMaxWidth?: number;
  jpegQuality?: number;
  /** false skips the screenshot (audio-only capture). */
  image?: boolean;
}

export interface NetflixCaptureResult {
  audioWebm: Blob;
  imageJpeg: Blob | null;
}

function control(action: 'seek' | 'play' | 'pause', ms?: number): void {
  window.postMessage({ source: M2_SOURCE, type: 'control', action, ms }, '*');
}

export async function captureNetflixSpan(
  video: HTMLVideoElement,
  startMs: number,
  endMs: number,
  opts: NetflixCaptureOptions = {},
): Promise<NetflixCaptureResult> {
  const t0 = Math.max(0, startMs - (opts.padStartMs ?? 500));
  const t1 = endMs + (opts.padEndMs ?? 500);
  if (!(t1 > t0)) throw new Error('Invalid capture range');
  const imageTime = Math.min(t1, Math.max(t0, opts.imageTimeMs ?? (t0 + t1) / 2));
  const prev = { ms: video.currentTime * 1000, paused: video.paused };

  let recording = false;
  let imageJpeg: Blob | null = null;
  try {
    control('pause');
    control('seek', t0);
    console.debug('[m2:nf] capture: seeking to', t0);
    await waitFor(() => Math.abs(video.currentTime * 1000 - t0) < 900, 8000, 'Netflix seek');

    console.debug('[m2:nf] capture: starting tab recording');
    const startRes = (await browser.runtime.sendMessage({ type: 'm2-record-start' })) as {
      ok: boolean;
      error?: string;
    };
    if (!startRes.ok) throw new Error(startRes.error ?? 'Recording failed to start');
    recording = true;
    control('play');
    console.debug('[m2:nf] capture: recording started, playing span');

    const deadline =
      performance.now() + (t1 - t0) / (video.playbackRate || 1) + 10_000;
    if (opts.image !== false) {
      await waitUntilTime(video, imageTime, deadline);
      imageJpeg = await grabNetflixFrame(video, opts).catch(() => null);
    }
    await waitUntilTime(video, t1, deadline);
    control('pause');

    recording = false;
    const stopRes = (await browser.runtime.sendMessage({ type: 'm2-record-stop' })) as {
      ok: boolean;
      error?: string;
      audioBase64?: string;
    };
    if (!stopRes.ok || !stopRes.audioBase64) {
      throw new Error(stopRes.error ?? 'Recording produced no audio');
    }
    return { audioWebm: base64ToBlob(stopRes.audioBase64, 'audio/webm'), imageJpeg };
  } finally {
    if (recording) {
      void browser.runtime.sendMessage({ type: 'm2-record-stop' }).catch(() => {});
    }
    control('pause');
    control('seek', prev.ms);
    if (!prev.paused) control('play');
  }
}

// Netflix chrome that must not appear in card screenshots: its own subtitle
// renders, the control bar, back/flag buttons — plus our overlay and toast.
const SHOT_HIDE_CSS = `
.player-timedtext,
.image-based-subtitles,
.watch-video--bottom-controls-container,
.watch-video--back-container,
.watch-video--flag-container,
[data-uia="player-controls-wrapper"],
#m2-overlay,
.m2-toast {
  visibility: hidden !important;
}
`;

/** The on-screen area showing actual video pixels: the object-fit content box
 * (excluding letterbox bars) intersected with every clipping ancestor, so an
 * oversized/offset video element never pulls in page chrome or the sidebar. */
function visibleVideoRect(video: HTMLVideoElement): DOMRect | null {
  const box = video.getBoundingClientRect();
  let { left, top, width, height } = box;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const fit = getComputedStyle(video).objectFit;
  if (vw > 0 && vh > 0 && (fit === 'contain' || fit === 'scale-down')) {
    const scale = Math.min(width / vw, height / vh, fit === 'scale-down' ? 1 : Infinity);
    const cw = vw * scale;
    const ch = vh * scale;
    left += (width - cw) / 2;
    top += (height - ch) / 2;
    width = cw;
    height = ch;
  }
  let right = left + width;
  let bottom = top + height;
  for (let el = video.parentElement; el; el = el.parentElement) {
    if (getComputedStyle(el).overflow === 'visible') continue;
    const clip = el.getBoundingClientRect();
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
  }
  left = Math.max(left, 0);
  top = Math.max(top, 0);
  right = Math.min(right, window.innerWidth);
  bottom = Math.min(bottom, window.innerHeight);
  if (right - left < 1 || bottom - top < 1) return null;
  return new DOMRect(left, top, right - left, bottom - top);
}

/** captureVisibleTab (full window) cropped to the visible video pixels. The
 * bitmap is in physical pixels, so CSS rects are scaled by the bitmap/viewport
 * ratio (devicePixelRatio alone is off under browser zoom). */
async function grabNetflixFrame(
  video: HTMLVideoElement,
  opts: NetflixCaptureOptions,
  type: 'image/jpeg' | 'image/png' = 'image/jpeg',
): Promise<Blob> {
  const hide = document.createElement('style');
  hide.textContent = SHOT_HIDE_CSS;
  document.head.append(hide);
  let res: { ok: boolean; error?: string; dataUrl?: string };
  try {
    // Two frames so the hide actually paints before the capture.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    res = (await browser.runtime.sendMessage({ type: 'm2-screenshot' })) as typeof res;
  } finally {
    hide.remove();
  }
  if (!res.ok || !res.dataUrl) throw new Error(res.error ?? 'captureVisibleTab failed');
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('screenshot decode failed'));
    img.src = res.dataUrl!;
  });
  const rect = visibleVideoRect(video);
  if (!rect) throw new Error('video is not visible');
  const dpr = img.naturalWidth / window.innerWidth || window.devicePixelRatio || 1;
  const srcW = rect.width * dpr;
  const srcH = rect.height * dpr;
  const scale = Math.min(1, (opts.imageMaxWidth ?? 1280) / srcW);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(srcW * scale);
  canvas.height = Math.round(srcH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.drawImage(img, rect.left * dpr, rect.top * dpr, srcW, srcH, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
      type,
      opts.jpegQuality ?? 0.9,
    );
  });
}

/** A PNG still at timeMs, without replaying audio. Seeks go through the
 * player API, which lands within ~1 s of the target. */
export async function captureNetflixFrame(
  video: HTMLVideoElement,
  timeMs: number,
  opts: Pick<NetflixCaptureOptions, 'imageMaxWidth'> = {},
): Promise<Blob> {
  control('pause');
  if (Math.abs(video.currentTime * 1000 - timeMs) > 120) {
    control('seek', timeMs);
    await waitFor(() => Math.abs(video.currentTime * 1000 - timeMs) < 900, 8000, 'Netflix seek');
  }
  await waitFor(() => !video.seeking && video.readyState >= 2, 5000, 'Netflix frame');
  return await grabNetflixFrame(video, opts, 'image/png');
}

function waitFor(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = performance.now() + timeoutMs;
    const poll = () => {
      if (cond()) resolve();
      else if (performance.now() >= deadline) reject(new Error(`${what} timed out`));
      else setTimeout(poll, 100);
    };
    poll();
  });
}

function waitUntilTime(video: HTMLVideoElement, targetMs: number, deadline: number): Promise<void> {
  return new Promise((resolve) => {
    const poll = () => {
      if (video.currentTime * 1000 >= targetMs || performance.now() >= deadline) resolve();
      else setTimeout(poll, 50);
    };
    poll();
  });
}
