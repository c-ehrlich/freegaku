import { blobToBase64 } from '@migaku2/extension/lib/blob';
import type { CaptureDraft } from '@migaku2/extension/lib/capture-editor';
import { captureFrame, captureSpan } from '@migaku2/extension/lib/capture';
import { captureTimingForSelection } from '@migaku2/extension/lib/capture-timing';
import { assertAnkiReachable, storeAudioTag } from '@migaku2/extension/lib/clipboard-media';
import type {
  M2TargetCheckRequest,
  MineRequestMessage,
  MineResponse,
  TargetCheckResponse,
  TargetOverride,
} from '@migaku2/extension/lib/messages';
import { audioBufferToMp3, webmOpusToMp3 } from '@migaku2/extension/lib/mp3';
import type { Overlay } from '@migaku2/extension/lib/overlay';
import { PlaybackPreviewSession } from '@migaku2/extension/lib/playback-preview';
import { promptFront } from '@migaku2/extension/lib/prompt';
import type { Sidebar, SidebarMineRequest } from '@migaku2/extension/lib/sidebar';
import { showToast } from '@migaku2/extension/lib/toast';
import type { SubtitleCue } from '@migaku2/subtitles';
import { INSTALL_LINK, NOT_CONNECTED, extension, sendMessage } from './bridge';
import { formatTime } from './controls';
import { extractAudio, extractFrame } from './extract';
import type { AudioTrack, MediaInfo } from './media';

export interface NowPlaying {
  title: string;
  cues: SubtitleCue[];
  /** null when only the browser could open the file. */
  media: MediaInfo | null;
  audio: AudioTrack | null;
}

interface Clip {
  startMs: number;
  endMs: number;
  imageMs: number;
}

/** Cards from the sidebar's ＋ and "Adjust & add", as on YouTube. */
export class Mining {
  private busy = false;
  private preview: PlaybackPreviewSession | null = null;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly sidebar: Sidebar,
    private readonly overlay: Overlay,
    private readonly overlayEnabled: () => boolean,
    private readonly now: () => NowPlaying | null,
  ) {}

  start(request: SidebarMineRequest): void {
    if (!extension.connected) showToast(NOT_CONNECTED, 'error', INSTALL_LINK);
    else if (request.adjust) this.openEditor(request);
    else void this.mine(request);
  }

  private openEditor(request: SidebarMineRequest): void {
    const now = this.now();
    if (!now || this.preview) return;
    const span = now.cues.slice(request.from, request.to + 1);
    const timing = captureTimingForSelection(span, request);
    if (!timing) return;
    const { video } = this;
    const session = new PlaybackPreviewSession({
      video,
      pause: () => video.pause(),
      play: () => void video.play().catch(() => {}),
      seek: (ms) => (video.currentTime = ms / 1000),
    });
    this.preview = session;
    this.overlay.setEnabled(false);
    const close = async (): Promise<void> => {
      if (this.preview === session) this.preview = null;
      await session.restore();
      this.overlay.setEnabled(this.overlayEnabled());
    };
    this.sidebar.showCaptureEditor({
      ...timing,
      selectedLineCount: span.length,
      onFrameChange: (ms) => session.showFrame(ms),
      onPreviewAudio: (draft) => session.playRange(draft.startMs, draft.endMs, draft.imageMs),
      onConfirm: async (draft) => {
        if (!(await this.mine(request, draft))) return false;
        await close();
        return true;
      },
      onCancel: () => void close(),
      onCopyAudio: (draft) => this.copyAudio(request, draft),
      onCopyImage: (draft) => this.copyImage(draft),
    });
  }

  /** false: nothing was attempted, so the editor stays open. */
  private async mine(request: SidebarMineRequest, draft?: CaptureDraft): Promise<boolean> {
    const now = this.now();
    const span = now?.cues.slice(request.from, request.to + 1) ?? [];
    if (!now || span.length === 0) return false;
    if (this.busy) {
      showToast('Still making the last card.', 'error');
      return false;
    }
    this.busy = true;
    this.sidebar.setRowBusy(request.from, request.to, true);
    try {
      const lines = span.map((cue) => cue.text);
      const target = await this.checkTarget(request, lines);
      if (!target) return false;

      const { padStartMs, padEndMs, imageMaxWidth, jpegQuality } = extension.settings;
      const startMs = draft?.startMs ?? Math.max(0, span[0]!.start - padStartMs);
      const endMs = draft?.endMs ?? span.at(-1)!.end + padEndMs;
      const clip = { startMs, endMs, imageMs: draft?.imageMs ?? (startMs + endMs) / 2 };
      const { mp3, jpeg } = await this.capture(now, clip, { imageMaxWidth, jpegQuality });
      const response = (await sendMessage({
        type: 'm2-mine',
        mode: request.mode,
        front: target.front,
        audioBase64: mp3 && (await blobToBase64(mp3)),
        imageBase64: jpeg && (await blobToBase64(jpeg)),
        lines,
        targetOverride: target.override,
        video: {
          id: now.title,
          title: `${now.title} (${formatTime(startMs / 1000)})`,
          author: '',
          startSec: Math.floor(startMs / 1000),
          url: '',
        },
      } satisfies MineRequestMessage)) as MineResponse;
      if (!response.ok) showToast(response.error, 'error');
      else if (target.front) showToast(`Created Basic card “${target.front}” ✓`);
      else showToast(response.word ? `Added to 「${response.word}」 ✓` : 'Card updated ✓');
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      this.busy = false;
      this.sidebar.setRowBusy(request.from, request.to, false);
    }
    return true;
  }

  /** Which card to write to; null when Anki is away or the learner backs out. */
  private async checkTarget(
    request: SidebarMineRequest,
    lines: string[],
  ): Promise<{ front?: string; override?: TargetOverride } | null> {
    const ping = (await sendMessage({ type: 'm2-anki-check' })) as MineResponse;
    if (!ping.ok) {
      showToast(ping.error, 'error');
      return null;
    }
    if (request.mode === 'basic') {
      const front = await promptFront(request.selText);
      return front ? { front } : null;
    }
    const check = (await sendMessage({
      type: 'm2-target-check',
      mode: 'update',
      lines,
    } satisfies M2TargetCheckRequest)) as TargetCheckResponse;
    if (check.ok) return { override: check.target };
    if (!('code' in check)) {
      showToast(check.error, 'error');
      return null;
    }
    const { word } = check.target;
    const confirmed = window.confirm(
      `The selected sentence does not contain “${word}”.\n\nUpdate the card for “${word}” anyway?`,
    );
    return confirmed ? { override: check.target } : null;
  }

  private async capture(
    now: NowPlaying,
    clip: Clip,
    options: { imageMaxWidth: number; jpegQuality: number },
  ): Promise<{ mp3: Blob | null; jpeg: Blob | null }> {
    if (now.media && now.audio) {
      try {
        const [audio, jpeg] = await Promise.all([
          extractAudio(now.media, now.audio, clip.startMs, clip.endMs),
          extractFrame(now.media, clip.imageMs, {
            maxWidth: options.imageMaxWidth,
            type: 'image/jpeg',
            quality: options.jpegQuality,
          }),
        ]);
        return { mp3: audioBufferToMp3(audio), jpeg };
      } catch (e) {
        console.warn('[player] reading the clip from the file failed; replaying it instead', e);
      }
    }
    const { audioWebm, imageJpeg } = await captureSpan(this.video, clip.startMs, clip.endMs, {
      padStartMs: 0,
      padEndMs: 0,
      imageTimeMs: clip.imageMs,
      ...options,
    });
    return { mp3: await webmOpusToMp3(audioWebm), jpeg: imageJpeg };
  }

  private async copyAudio(request: SidebarMineRequest, draft: CaptureDraft): Promise<string> {
    const now = this.now();
    if (!now?.media || !now.audio) throw new Error('The sound can’t be read from this file.');
    await assertAnkiReachable();
    this.sidebar.setRowBusy(request.from, request.to, true);
    try {
      const audio = await extractAudio(now.media, now.audio, draft.startMs, draft.endMs);
      const name = `${now.title}_${Math.floor(draft.startMs / 1000)}`;
      return await storeAudioTag(await blobToBase64(audioBufferToMp3(audio)), name);
    } finally {
      this.sidebar.setRowBusy(request.from, request.to, false);
    }
  }

  private async copyImage(draft: CaptureDraft): Promise<Blob> {
    const { imageMaxWidth } = extension.settings;
    const media = this.now()?.media;
    if (media) {
      try {
        return await extractFrame(media, draft.imageMs, { maxWidth: imageMaxWidth, type: 'image/png' });
      } catch (e) {
        console.warn('[player] reading the frame from the file failed; using the player', e);
      }
    }
    return await captureFrame(this.video, draft.imageMs, { imageMaxWidth });
  }
}
