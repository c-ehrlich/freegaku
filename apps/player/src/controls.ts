import { icon, setButtonContent } from '@migaku2/extension/lib/ui/icons';
import type { IconName } from '@migaku2/extension/lib/ui/icons';

const HIDE_AFTER_MS = 2500;
const SPEEDS = [0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];

/** The bar over the video. The browser's own controls can't be used: their
 * full screen shows the video alone, without subtitles or sidebar. */
export class Controls {
  readonly host = document.createElement('div');
  onOpen?: () => void;
  onAudio?: (index: number) => void;
  onToggleSidebar?: () => void;
  onOffset?: (offsetMs: number) => void;
  /** Make the previous (-1) or next (1) line start at the current time. */
  onAlign?: (direction: 1 | -1) => void;

  private readonly play = this.button('play', 'Play (Space)', () => this.togglePlay());
  private readonly mute = this.button('volume', 'Mute (M)', () => (this.video.muted = !this.video.muted));
  private readonly full = this.button('maximize', 'Full screen (F)', () => this.toggleFullscreen());
  private readonly timeEl = document.createElement('span');
  private readonly seek = this.slider('Position', 'player-seek');
  private readonly volume = this.slider('Volume', 'player-volume');
  private readonly audio = this.select('Audio track');
  private readonly speed = this.select('Speed');
  private readonly syncPanel = document.createElement('div');
  private readonly syncValue = document.createElement('output');
  private readonly syncButton: HTMLButtonElement;
  private offsetMs = 0;
  private hideTimer: number | undefined;
  private scrubbing = false;

  constructor(
    private readonly stage: HTMLElement,
    private readonly video: HTMLVideoElement,
  ) {
    this.host.id = 'controls';
    this.timeEl.className = 'player-time';
    this.audio.hidden = true;
    this.audio.addEventListener('change', () => this.onAudio?.(this.audio.selectedIndex));
    this.speed.append(...SPEEDS.map((s) => new Option(`${s}×`, String(s), s === 1, s === 1)));
    this.speed.addEventListener('change', () => (video.playbackRate = Number(this.speed.value)));

    this.buildSyncPanel();
    this.syncButton = this.button('timer', 'Subtitle timing', () => this.toggleSync());
    this.syncButton.setAttribute('aria-expanded', 'false');

    const spacer = document.createElement('span');
    spacer.className = 'player-spacer';
    const row = document.createElement('div');
    row.className = 'player-row';
    row.append(
      this.play, this.mute, this.volume, this.timeEl, spacer,
      this.audio, this.speed, this.syncButton,
      this.button('folderOpen', 'Open files (O)', () => this.onOpen?.()),
      this.button('panelRight', 'Show or hide the sidebar (Alt+T)', () => this.onToggleSidebar?.()),
      this.full,
    );
    this.host.append(this.syncPanel, this.seek, row);
    stage.append(this.host);

    this.seek.addEventListener('input', () => {
      this.scrubbing = true;
      this.showTime(Number(this.seek.value));
    });
    this.seek.addEventListener('change', () => {
      this.scrubbing = false;
      video.currentTime = Number(this.seek.value);
    });
    this.volume.max = '1';
    this.volume.addEventListener('input', () => {
      video.muted = false;
      video.volume = Number(this.volume.value);
    });
    for (const type of ['play', 'pause', 'volumechange', 'timeupdate', 'durationchange', 'seeking', 'ratechange']) {
      video.addEventListener(type, () => this.render());
    }
    document.addEventListener('fullscreenchange', () => this.render());

    stage.addEventListener('pointermove', () => this.wake());
    stage.addEventListener('pointerleave', () => this.sleepSoon(300));
    this.host.addEventListener('focusin', () => this.wake());
    video.addEventListener('pause', () => this.wake());
    video.addEventListener('play', () => this.wake());
    video.addEventListener('click', () => {
      if (this.syncPanel.hidden) this.togglePlay();
      else this.toggleSync();
    });
    video.addEventListener('dblclick', () => this.toggleFullscreen());
    this.render();
  }

  setAudioTracks(labels: string[], selected: number): void {
    this.audio.replaceChildren(...labels.map((label) => new Option(label)));
    this.audio.selectedIndex = selected;
    this.audio.hidden = labels.length < 2;
  }

  setOffset(offsetMs: number, available: boolean): void {
    this.offsetMs = offsetMs;
    this.syncButton.disabled = !available;
    this.syncButton.classList.toggle('m2-on', offsetMs !== 0);
    this.syncValue.textContent = formatOffset(offsetMs);
    if (!available && !this.syncPanel.hidden) this.toggleSync();
  }

  togglePlay(): void {
    if (this.video.paused) void this.video.play().catch(() => {});
    else this.video.pause();
  }

  toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  }

  /** Show the bar, and hide it again if nothing happens. */
  wake(): void {
    this.stage.classList.add('controls-on');
    this.sleepSoon(HIDE_AFTER_MS);
  }

  private sleepSoon(ms: number): void {
    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      const busy = this.video.paused || !this.syncPanel.hidden || this.host.matches(':hover, :has(:focus-visible)');
      if (!busy) this.stage.classList.remove('controls-on');
    }, ms);
  }

  private toggleSync(): void {
    this.syncPanel.hidden = !this.syncPanel.hidden;
    this.syncButton.setAttribute('aria-expanded', String(!this.syncPanel.hidden));
    this.wake();
  }

  private buildSyncPanel(): void {
    this.syncPanel.className = 'player-sync m2-inverse';
    this.syncPanel.hidden = true;
    const title = document.createElement('strong');
    title.textContent = 'Subtitle timing';
    const nudge = document.createElement('div');
    nudge.className = 'player-nudge';
    const step = (ms: number, label: string): HTMLButtonElement =>
      this.textButton(label, () => this.onOffset?.(this.offsetMs + ms));
    nudge.append(step(-1000, '−1 s'), step(-100, '−0.1'), this.syncValue, step(100, '+0.1'), step(1000, '+1 s'));
    const hint = document.createElement('p');
    hint.textContent = 'Or pause where someone starts speaking and line up the subtitles:';
    const align = document.createElement('div');
    align.className = 'player-align';
    align.append(
      this.textButton('Previous line starts here', () => this.onAlign?.(-1)),
      this.textButton('Next line starts here', () => this.onAlign?.(1)),
    );
    this.syncPanel.append(title, nudge, hint, align, this.textButton('Reset', () => this.onOffset?.(0)));
  }

  private render(): void {
    const { video } = this;
    this.setIcon(this.play, video.paused ? 'play' : 'pause', video.paused ? 'Play (Space)' : 'Pause (Space)');
    const silent = video.muted || video.volume === 0;
    this.setIcon(this.mute, silent ? 'volumeOff' : 'volume', silent ? 'Unmute (M)' : 'Mute (M)');
    this.setIcon(
      this.full,
      document.fullscreenElement ? 'minimize' : 'maximize',
      document.fullscreenElement ? 'Leave full screen (F)' : 'Full screen (F)',
    );
    this.volume.value = String(silent ? 0 : video.volume);
    fillSlider(this.volume);
    this.speed.value = String(video.playbackRate);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    this.seek.max = String(duration);
    if (!this.scrubbing) {
      this.seek.value = String(video.currentTime);
      this.showTime(video.currentTime);
    }
  }

  private showTime(sec: number): void {
    const text = `${formatTime(sec)} / ${formatTime(Number(this.seek.max))}`;
    if (this.timeEl.textContent !== text) this.timeEl.textContent = text;
    this.seek.setAttribute('aria-valuetext', formatTime(sec));
    fillSlider(this.seek);
  }

  private setIcon(el: HTMLButtonElement, name: IconName, label: string): void {
    if (el.dataset.icon === name) return;
    el.dataset.icon = name;
    setButtonContent(el, name);
    el.title = el.ariaLabel = label;
  }

  private button(name: IconName, label: string, onClick: () => void): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'm2-icon-btn';
    el.append(icon(name));
    el.title = el.ariaLabel = label;
    el.addEventListener('click', onClick);
    return el;
  }

  private textButton(label: string, onClick: () => void): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'm2-btn m2-outline';
    el.textContent = label;
    el.addEventListener('click', onClick);
    return el;
  }

  private slider(label: string, className: string): HTMLInputElement {
    const el = document.createElement('input');
    Object.assign(el, { type: 'range', min: '0', max: '0', step: 'any', value: '0', className, ariaLabel: label });
    return el;
  }

  private select(label: string): HTMLSelectElement {
    const el = document.createElement('select');
    Object.assign(el, { className: 'm2-select', title: label, ariaLabel: label });
    return el;
  }
}

function fillSlider(el: HTMLInputElement): void {
  const max = Number(el.max);
  el.style.setProperty('--fill', `${max > 0 ? (Number(el.value) / max) * 100 : 0}%`);
}

export function formatTime(sec: number): string {
  const total = Math.floor(Math.max(0, sec));
  const two = (n: number): string => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}

export function formatOffset(ms: number): string {
  const sign = ms > 0 ? '+' : ms < 0 ? '−' : '';
  return `${sign}${(Math.abs(ms) / 1000).toFixed(1)} s`;
}
