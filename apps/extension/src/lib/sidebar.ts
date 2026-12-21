import { findLoose } from '@migaku2/japanese';
import type { LooseRange, LooseWord } from '@migaku2/japanese';
import { buildSearchText, findExact, toMatch } from '@migaku2/subtitles';
import type { SearchMatch, SearchText, SubtitleCue } from '@migaku2/subtitles';
import { CaptureEditor } from './capture-editor';
import type { CaptureEditorOptions } from './capture-editor';
import { formatClock, toTranscriptCues } from './assistant';
import { AssistantPanel } from './assistant-panel';
import type { AssistantPanelOptions } from './assistant-panel';
import { explainContextFromCues } from './explain';
import type {
  AssistantTurn,
  M2ExpandQueryRequest,
  M2ExpandQueryResponse,
  TrackInfo,
  VideoInfo,
} from './messages';
import { SEARCH_CSS, SearchBar } from './search-bar';
import { SUMMARY_MAX_CHARS, measureTranscript, summaryContextFromCues } from './summary';
import { showToast } from './toast';
import { icon, setButtonContent } from './ui/icons';
import { ensureUiStyles } from './ui/tokens';

export interface SidebarMineRequest {
  from: number;
  to: number;
  mode: 'update' | 'basic';
  selText: string;
  /** Text dragging opens the timing editor; row ＋ and Alt+M stay one-step. */
  adjust: boolean;
  /** Character offsets within the first/last touched cue. */
  startOffset?: number;
  endOffset?: number;
}

const STORAGE_SEARCH_LOOSE = 'searchLoose';

// Plain DOM, no shadow root: Yomitan must be able to scan the subtitle text,
// and shadow-root piercing is not something we can rely on. All styles are
// namespaced under #m2-sidebar and scoped with high-specificity selectors;
// colors, type and shape come from the tokens in ./ui/tokens.
//
// YouTube sets <html dark> in dark mode; its --yt-spec-* vars aren't reliably
// resolvable from injected elements, so the tokens carry both themes.
const SIDEBAR_CSS = `
#m2-sidebar {
  --m2-search-height: 0px;
  display: flex;
  flex-direction: column;
  background: var(--m2-surface);
  border-radius: var(--m2-radius);
  margin-bottom: 16px;
  overflow: hidden;
}
#m2-sidebar.m2-searching {
  --m2-search-height: 40px;
}
#m2-sidebar.m2-searching:has(.m2-search-hint:not([hidden])) {
  --m2-search-height: 62px;
}
#m2-sidebar.m2-floating {
  position: fixed;
  top: 72px;
  right: 16px;
  z-index: 2147482000;
  box-sizing: border-box;
  min-width: 0;
  width: min(420px, calc(100vw - 32px));
  max-height: calc(100vh - 88px);
  margin: 0;
  background: var(--m2-bg);
  border: 1px solid var(--m2-border);
  box-shadow: var(--m2-shadow);
}
:fullscreen #m2-sidebar.m2-floating {
  top: 16px;
  max-height: calc(100vh - 32px);
}
#m2-sidebar .m2-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 8px 4px 12px;
}
#m2-sidebar .m2-title {
  flex: none;
  margin-right: 6px;
  font-size: 14px;
  font-weight: 700;
}
#m2-sidebar .m2-track-select {
  flex: 1;
  margin-right: 4px;
}
#m2-sidebar .m2-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 16px;
  font-size: 13px;
  color: var(--m2-muted-fg);
}
#m2-sidebar .m2-status .m2-btn {
  height: 28px;
  font-size: 13px;
  margin-left: auto;
}
#m2-sidebar .m2-list {
  position: relative;
  max-height: calc(100vh - 280px - var(--m2-search-height));
  min-height: 120px;
  overflow-y: auto;
  padding: 6px;
  scrollbar-width: thin;
  scrollbar-color: var(--m2-input) transparent;
}
#m2-sidebar.m2-floating .m2-list {
  max-height: calc(100vh - 220px - var(--m2-search-height));
}
#m2-sidebar.m2-editing .m2-list {
  max-height: calc(100vh - 530px - var(--m2-search-height));
  min-height: 80px;
}
#m2-sidebar.m2-floating.m2-editing .m2-list {
  max-height: calc(100vh - 470px - var(--m2-search-height));
}
#m2-sidebar.m2-assisting .m2-list {
  max-height: calc(100vh - 620px - var(--m2-search-height));
  min-height: 80px;
}
#m2-sidebar.m2-floating.m2-assisting .m2-list {
  max-height: calc(100vh - 560px - var(--m2-search-height));
}
#m2-sidebar .m2-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 24px;
  align-items: start;
  gap: 10px;
  padding: 4px 6px 4px 8px;
  border-radius: var(--m2-row-radius);
  cursor: default;
  transition: background-color 0.12s;
}
#m2-sidebar .m2-row:hover {
  background: var(--m2-hover);
}
#m2-sidebar .m2-row.m2-active {
  background: var(--m2-active);
  color: var(--m2-active-fg);
  box-shadow: inset var(--m2-active-bar) 0 0 var(--m2-primary);
}
#m2-sidebar .m2-time {
  min-width: 38px;
  padding: 0;
  border: none;
  background: none;
  color: var(--m2-muted-fg);
  font: 400 12px/calc(var(--m2-cue-size) * var(--m2-cue-leading)) var(--m2-font-time);
  font-variant-numeric: tabular-nums;
  text-align: right;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}
#m2-sidebar .m2-time:hover {
  color: var(--m2-fg);
  text-decoration: underline;
}
#m2-sidebar .m2-row.m2-active .m2-time {
  color: var(--m2-time);
  font-weight: 500;
}
#m2-sidebar .m2-text {
  font-family: var(--m2-font-cue);
  font-size: var(--m2-cue-size);
  font-weight: var(--m2-cue-weight);
  line-height: var(--m2-cue-leading);
  white-space: pre-wrap;
  word-break: break-word;
  text-wrap: pretty;
  color: inherit;
  /* Player containers (Netflix) disable selection; subtitle dragging must opt in. */
  user-select: text;
  -webkit-user-select: text;
}
#m2-sidebar .m2-add {
  width: 24px;
  height: 24px;
  margin-top: calc((var(--m2-cue-size) * var(--m2-cue-leading) - 24px) / 2);
  border-radius: 50%;
  background: var(--m2-primary-soft);
  color: var(--m2-primary);
  opacity: 0;
  transition: opacity 0.12s, background-color 0.12s, color 0.12s;
  user-select: none;
  -webkit-user-select: none;
}
#m2-sidebar .m2-add .m2-icon {
  width: 14px;
  height: 14px;
}
#m2-sidebar .m2-add:hover:not(:disabled) {
  background: var(--m2-primary);
  color: var(--m2-primary-fg);
}
#m2-sidebar .m2-row:hover .m2-add {
  opacity: 1;
}
#m2-sidebar .m2-row.m2-busy .m2-add {
  opacity: 1;
  pointer-events: none;
}
#m2-sidebar #m2-chip {
  position: fixed;
  z-index: 2147483000;
  transform: translate(-50%, 0);
  display: none;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--m2-border);
  border-radius: calc(var(--m2-radius-btn) + 3px);
  background: var(--m2-bg);
  color: var(--m2-fg);
  box-shadow: var(--m2-shadow);
  white-space: nowrap;
  animation: m2-chip-in 120ms ease-out;
}
@keyframes m2-chip-in {
  from { opacity: 0; transform: translate(-50%, -3px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
#m2-sidebar #m2-chip .m2-btn {
  height: 30px;
  padding: 0 12px;
  font-size: 13px;
}
${SEARCH_CSS}`;

export class Sidebar {
  readonly host: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly selectEl: HTMLSelectElement;
  private readonly statusEl: HTMLElement;
  private readonly chipEl: HTMLElement;
  private readonly chipAdjustEl: HTMLButtonElement;
  private readonly captureEditor: CaptureEditor;
  private readonly assistantPanel: AssistantPanel;
  /** What the docked assistant panel is showing, if open. */
  private assistantKind: 'explain' | 'summary' | null = null;
  /** The summary thread for the cues it was written from; dropped when they change. */
  private summary: SummaryState | null = null;
  private generating = false;
  private readonly searchBar: SearchBar;
  /** The cues flattened for searching; built on the first search. */
  private searchText: SearchText | null = null;
  /** Kana in the transcript: loose search has something to work with. */
  private japanese = false;
  /** The words the current query may mean; null until the background answers. */
  private looseWords: { query: string; words: LooseWord[] } | null = null;
  private matches: SidebarMatch[] = [];
  private currentMatch = -1;
  /** The learner is looking at matches, so the list must not follow playback. */
  private browsingMatches = false;
  /** Stepped since the query last changed. */
  private steppedMatches = false;
  private searchEl!: HTMLButtonElement;
  private summarizeEl!: HTMLButtonElement;
  private genEl!: HTMLButtonElement;
  private copyEl!: HTMLButtonElement;
  private copyResetTimeout: number | undefined;
  private rows: HTMLElement[] = [];
  private cues: SubtitleCue[] = [];
  private activeIndex = -1;
  private hovering = false;
  private chipSpan: SidebarMineRequest | null = null;

  onSeek?: (ms: number) => void;
  onTrackChange?: (index: number) => void;
  onRetry?: () => void;
  /** Mine cue lines [from..to] (inclusive; from === to for a single line).
   * mode 'basic' (Alt+click) creates a standalone Basic card; selText is the
   * text that was selected when the action fired (Front prefill). */
  onMine?: (request: SidebarMineRequest) => void;
  /** Waveform button: start (or stop, while running) Whisper generation. */
  onGenerate?: () => void;
  /** Details of the video playing, for Explain and Summary; null ignores the click. */
  videoInfo?: () => VideoInfo | null;

  setGenerating(running: boolean): void {
    this.generating = running;
    this.renderSummarizeButton();
    setButtonContent(this.genEl, running ? 'stop' : 'audioLines');
    this.genEl.classList.toggle('m2-on', running);
    this.genEl.title = running ? 'Stop generating' : 'Generate subtitles with Whisper';
  }

  setGenerateAvailable(available: boolean): void {
    this.genEl.hidden = !available;
  }

  constructor() {
    ensureUiStyles();
    this.host = document.createElement('div');
    this.host.id = 'm2-sidebar';
    this.host.className = 'm2-theme';

    const style = document.createElement('style');
    style.textContent = SIDEBAR_CSS;
    this.host.append(style);

    const header = document.createElement('div');
    header.className = 'm2-header';
    const title = document.createElement('span');
    title.className = 'm2-title';
    title.textContent = 'Subtitles';
    this.selectEl = document.createElement('select');
    this.selectEl.className = 'm2-select m2-track-select';
    this.selectEl.addEventListener('change', () => {
      this.onTrackChange?.(this.selectEl.selectedIndex);
    });
    this.genEl = document.createElement('button');
    this.genEl.className = 'm2-icon-btn m2-gen';
    setButtonContent(this.genEl, 'audioLines');
    this.genEl.title = 'Generate subtitles with Whisper';
    this.genEl.ariaLabel = 'Generate subtitles with Whisper';
    this.genEl.addEventListener('click', () => this.onGenerate?.());
    this.copyEl = document.createElement('button');
    this.copyEl.className = 'm2-icon-btn m2-copy';
    setButtonContent(this.copyEl, 'copy');
    this.copyEl.title = 'No subtitles to copy';
    this.copyEl.ariaLabel = 'Copy all subtitles';
    this.copyEl.disabled = true;
    this.copyEl.addEventListener('click', () => void this.copySubtitles());
    this.summarizeEl = document.createElement('button');
    this.summarizeEl.className = 'm2-icon-btn m2-summarize';
    setButtonContent(this.summarizeEl, 'sparkles');
    this.summarizeEl.ariaLabel = 'Summarize this video';
    this.summarizeEl.addEventListener('click', () => this.toggleSummaryPanel());
    this.renderSummarizeButton();
    this.searchEl = document.createElement('button');
    this.searchEl.className = 'm2-icon-btn m2-search-toggle';
    setButtonContent(this.searchEl, 'search');
    this.searchEl.title = 'Search subtitles';
    this.searchEl.ariaLabel = 'Search subtitles';
    this.searchEl.disabled = true;
    this.searchEl.addEventListener('click', () => {
      if (this.searchBar.isOpen) this.closeSearch();
      else this.openSearch();
    });
    header.append(title, this.selectEl, this.searchEl, this.genEl, this.summarizeEl, this.copyEl);

    this.searchBar = new SearchBar();
    this.searchBar.onQuery = () => this.runSearch();
    this.searchBar.onLooseChange = (loose) => {
      void browser.storage.local.set({ [STORAGE_SEARCH_LOOSE]: loose });
      this.runSearch();
    };
    void browser.storage.local
      .get(STORAGE_SEARCH_LOOSE)
      .then((stored) => this.searchBar.setLoose(stored[STORAGE_SEARCH_LOOSE] === true));
    this.searchBar.onStep = (direction) => this.stepMatch(direction);
    this.searchBar.onClose = () => this.closeSearch();

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'm2-status';
    this.statusEl.hidden = true;

    this.listEl = document.createElement('div');
    this.listEl.className = 'm2-list';
    this.listEl.addEventListener('mouseenter', () => (this.hovering = true));
    this.listEl.addEventListener('mouseleave', () => (this.hovering = false));
    // The chip is position: fixed; keep it under the selection as the list scrolls.
    this.listEl.addEventListener('scroll', () => this.chipSpan && this.updateChip(), { passive: true });

    this.captureEditor = new CaptureEditor();
    this.assistantPanel = new AssistantPanel();

    // Floating chip shown for any subtitle text selection.
    // position: fixed escapes the host's overflow clipping.
    this.chipEl = document.createElement('div');
    this.chipEl.id = 'm2-chip';
    this.chipEl.className = 'm2-inverse';
    // Keep the selection alive: a mousedown would collapse it before click.
    this.chipEl.addEventListener('mousedown', (e) => e.preventDefault());
    this.chipAdjustEl = document.createElement('button');
    this.chipAdjustEl.type = 'button';
    this.chipAdjustEl.className = 'm2-btn';
    setButtonContent(this.chipAdjustEl, 'scissors', 'Adjust & add');
    this.chipAdjustEl.addEventListener('click', (e) => {
      const span = this.takeChipSpan();
      if (span) this.onMine?.({ ...span, mode: e.altKey ? 'basic' : 'update' });
    });
    const chipExplain = document.createElement('button');
    chipExplain.type = 'button';
    chipExplain.className = 'm2-btn';
    setButtonContent(chipExplain, 'lightbulb', 'Explain');
    chipExplain.title = 'Explain this in the context of the video';
    chipExplain.addEventListener('click', () => {
      const span = this.takeChipSpan();
      if (span) this.showExplainPanel(span);
    });
    this.chipEl.append(this.chipAdjustEl, chipExplain);
    document.addEventListener('selectionchange', () => {
      clearTimeout(this.selDebounce);
      this.selDebounce = window.setTimeout(() => this.updateChip(), 150);
    });

    this.host.append(
      header,
      this.searchBar.host,
      this.statusEl,
      this.listEl,
      this.captureEditor.host,
      this.assistantPanel.host,
      this.chipEl,
    );
  }

  private selDebounce: number | undefined;

  setTracks(tracks: TrackInfo[], selectedIndex: number): void {
    this.selectEl.replaceChildren(
      ...tracks.map((t) => {
        const opt = document.createElement('option');
        // "Japanese (auto-generated)" → "Japanese (auto)": fits the header.
        const label = t.label.replace(/\s*\(auto-generated\)/i, '');
        opt.textContent = t.kind === 'asr' ? `${label} (auto)` : label;
        return opt;
      }),
    );
    this.selectEl.selectedIndex = selectedIndex;
    this.selectEl.hidden = tracks.length === 0;
  }

  setCues(cues: SubtitleCue[]): void {
    this.cancelCaptureEditor();
    // Empty cues mean a new video or track is loading. Generation growing the
    // current track keeps an open explanation (its context is a snapshot).
    if (cues.length === 0) this.closeAssistantPanel();
    // A summary belongs to the exact transcript it was written from.
    if (this.summary && this.summary.cues !== cues) {
      this.summary = null;
      if (this.assistantKind === 'summary') this.closeAssistantPanel();
    }
    this.cues = cues;
    this.copyEl.disabled = cues.length === 0;
    this.copyEl.title = cues.length === 0 ? 'No subtitles to copy' : 'Copy all subtitles';
    this.renderSummarizeButton();
    this.activeIndex = -1;
    this.hideChip();
    this.rows = cues.map((cue, i) => {
      const row = document.createElement('div');
      row.className = 'm2-row';

      const time = document.createElement('button');
      time.className = 'm2-time';
      time.textContent = formatTime(cue.start);
      time.title = 'Jump here';
      time.addEventListener('click', () => this.seekTo(cue));

      const text = document.createElement('div');
      text.className = 'm2-text';
      text.textContent = cue.text;
      // Seek on text click too, but never when the user is selecting text
      // (selection across rows is how multi-line mining works).
      text.addEventListener('click', () => {
        if (window.getSelection()?.isCollapsed) this.seekTo(cue);
      });

      const add = document.createElement('button');
      add.className = 'm2-icon-btn m2-add';
      add.append(icon('plus'));
      add.title = 'Add audio + screenshot to the last mined Anki card\nAlt+click: new Basic card';
      add.addEventListener('click', (e) => {
        const selText = window.getSelection()?.toString().trim() ?? '';
        this.onMine?.({
          from: i,
          to: i,
          mode: e.altKey ? 'basic' : 'update',
          selText,
          adjust: false,
        });
      });

      row.append(time, text, add);
      row.dataset.i = String(i);
      return row;
    });
    this.listEl.replaceChildren(...this.rows);
    this.searchText = null;
    this.japanese = mostlyJapanese(cues);
    this.searchBar.setLooseAvailable(this.japanese);
    this.searchEl.disabled = cues.length === 0 && !this.searchBar.isOpen;
    if (cues.length === 0) this.browsingMatches = false;
    // New cues under an open search (track switch, generation growing the
    // transcript) must not move the learner around.
    if (this.searchBar.isOpen) this.runSearch({ keepPlace: true });
  }

  private seekTo(cue: SubtitleCue): void {
    this.browsingMatches = false; // follow playback from here
    this.onSeek?.(cue.start);
  }

  setStatus(message: string | null, withRetry = false): void {
    this.statusEl.hidden = message === null;
    this.statusEl.replaceChildren();
    if (message === null) return;
    if (message.endsWith('…')) this.statusEl.append(icon('loader', 'm2-spin'));
    else if (withRetry) this.statusEl.append(icon('circleAlert'));
    this.statusEl.append(message);
    if (withRetry) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'm2-btn m2-outline';
      setButtonContent(retry, 'rotate', 'Retry');
      retry.addEventListener('click', () => this.onRetry?.());
      this.statusEl.append(retry);
    }
  }

  /** Highlight the most recently started cue at time t (ms); optionally keep
   * it vertically centered. Deliberately ignores cue end: during inter-line
   * gaps (common in ASR tracks) the line you just heard stays highlighted,
   * which is what you want when mining. */
  updateTime(tMs: number, autoscroll: boolean): void {
    let next = -1;
    for (let i = 0; i < this.cues.length; i++) {
      if (this.cues[i]!.start > tMs) break;
      next = i;
    }
    if (next === this.activeIndex) return;
    if (this.activeIndex >= 0) this.rows[this.activeIndex]?.classList.remove('m2-active');
    this.activeIndex = next;
    if (next >= 0) {
      this.rows[next]?.classList.add('m2-active');
      if (autoscroll && !this.hovering && this.followsPlayback) this.centerRow(next);
    }
  }

  /** Index of the currently highlighted cue, or -1. */
  get activeCueIndex(): number {
    return this.activeIndex;
  }

  /** Snap the active row back to the vertical center (e.g. on play-resume). */
  recenter(): void {
    if (this.activeIndex >= 0 && this.followsPlayback) this.centerRow(this.activeIndex);
  }

  private get followsPlayback(): boolean {
    return !this.captureEditor.isOpen && !this.browsingMatches;
  }

  setRowBusy(from: number, to: number, busy: boolean): void {
    for (let i = from; i <= to; i++) {
      const row = this.rows[i];
      if (!row) continue;
      row.classList.toggle('m2-busy', busy);
      const add = row.querySelector<HTMLButtonElement>('.m2-add');
      if (add) setButtonContent(add, busy ? 'loader' : 'plus');
    }
  }

  setVisible(visible: boolean): void {
    this.host.style.display = visible ? '' : 'none';
    if (!visible) {
      this.hideChip();
      this.cancelCaptureEditor();
      this.closeAssistantPanel();
      this.closeSearch();
    }
  }

  private openSearch(): void {
    this.host.classList.add('m2-searching');
    this.searchEl.classList.add('m2-on');
    this.searchBar.open();
    if (this.japanese) void expandQuery(''); // load the word list while the learner types
    this.runSearch();
  }

  private closeSearch(): void {
    if (!this.searchBar.isOpen) return;
    this.searchBar.close();
    this.host.classList.remove('m2-searching');
    this.searchEl.classList.remove('m2-on');
    this.searchEl.disabled = this.cues.length === 0;
    this.browsingMatches = false;
    this.showMatches([], -1);
    this.recenter();
  }

  /** Search for the typed query. keepPlace: the cues changed under the same
   * query, so stay on the current match and don't scroll. */
  private runSearch({ keepPlace = false } = {}): void {
    this.searchText ??= buildSearchText(this.cues);
    const text = this.searchText;
    const query = this.searchBar.query;
    const words = this.looseWords?.query === query ? this.looseWords.words : null;
    if (this.japanese && query && !words) this.requestLooseWords(query);
    const loose = this.japanese && query ? findLoose(text, query, words ?? []) : [];
    const matches: SidebarMatch[] =
      this.japanese && this.searchBar.loose
        ? loose.map((range) => ({ ...toMatch(text, range), exact: range.exact }))
        : findExact(text, query).map((range) => ({ ...toMatch(text, range), exact: true }));
    this.showSearchHint(matches.length, loose, words !== null || !this.japanese);
    const place = keepPlace ? this.matches[this.currentMatch] : undefined;
    // Like a browser's find: start from where the learner is, not from the top.
    const next = matches.findIndex((m) =>
      place
        ? m.from > place.from || (m.from === place.from && m.startOffset >= place.startOffset)
        : m.to >= this.activeIndex,
    );
    if (!keepPlace) {
      this.browsingMatches = matches.length > 0;
      this.steppedMatches = false;
    }
    this.showMatches(matches, next >= 0 ? next : matches.length - 1);
    if (!keepPlace) this.revealMatch();
  }

  /** Search again once the background says what words the query may mean. */
  private requestLooseWords(query: string): void {
    void expandQuery(query).then((words) => {
      if (!this.searchBar.isOpen || this.searchBar.query !== query) return;
      this.looseWords = { query, words };
      this.runSearch({ keepPlace: !this.searchBar.loose || this.steppedMatches });
    });
  }

  /** In exact mode, say what loose would add; in loose mode, what it matched. */
  private showSearchHint(shown: number, loose: LooseRange[], settled: boolean): void {
    if (!settled && shown > 0) return; // keep the line steady until the words are in
    if (this.searchBar.loose) {
      const words = [...new Set(loose.flatMap((m) => m.word ?? []))];
      const obvious = words.every((word) => word === this.searchBar.query);
      this.searchBar.setHint(obvious ? null : `Matching ${words.join('、')}`);
      return;
    }
    const more = loose.filter((m) => !m.exact).length;
    if (more === 0) this.searchBar.setHint(null);
    else if (shown === 0) this.searchBar.setHint(`No exact matches · ${more} loose`, true);
    else this.searchBar.setHint(`${more} more loose ${more === 1 ? 'match' : 'matches'}`, true);
  }

  private stepMatch(direction: 1 | -1): void {
    const total = this.matches.length;
    if (total === 0) return;
    this.browsingMatches = true;
    this.steppedMatches = true;
    this.showMatches(this.matches, (this.currentMatch + direction + total) % total);
    this.revealMatch();
  }

  private revealMatch(): void {
    const match = this.matches[this.currentMatch];
    if (match) this.centerRow(match.from, 'instant');
  }

  /** Paint matches with the CSS Custom Highlight API: the cue text nodes stay
   * whole, which Yomitan and selection offsets rely on. */
  private showMatches(matches: SidebarMatch[], current: number): void {
    this.matches = matches;
    this.currentMatch = current;
    this.searchBar.setCount(current + 1, matches.length);
    const exact = new Highlight();
    const loose = new Highlight();
    const active = new Highlight();
    active.priority = 1;
    matches.forEach((match, i) => {
      const start = this.cueTextNode(match.from);
      const end = this.cueTextNode(match.to);
      if (!start || !end) return;
      (i === current ? active : match.exact ? exact : loose).add(
        new StaticRange({
          startContainer: start,
          startOffset: match.startOffset,
          endContainer: end,
          endOffset: match.endOffset,
        }),
      );
    });
    CSS.highlights.set('m2-search', exact);
    CSS.highlights.set('m2-search-loose', loose);
    CSS.highlights.set('m2-search-current', active);
  }

  private cueTextNode(i: number): Node | null {
    return this.rows[i]?.querySelector('.m2-text')?.firstChild ?? null;
  }

  showExplainPanel(request: SidebarMineRequest): void {
    const info = this.videoInfo?.();
    const selection = { from: request.from, to: request.to, selectedText: request.selText };
    const context = info ? explainContextFromCues(this.cues, selection, info) : null;
    if (!context) return;
    const count = context.to - context.from + 1;
    this.openAssistantPanel('explain', context.from, {
      title: 'Explain',
      icon: 'lightbulb',
      meta: count === 1 ? '1 selected line' : `${count} selected lines`,
      quote: context.selectedText,
      ask: { label: 'Explain', placeholder: 'What would you like explained? (optional)' },
      start: (history, question) => ({ type: 'explain', request: { context, history, question } }),
    });
  }

  /** Sparkle button: open the summary (asking first when the transcript is over budget),
   * or close it when it is already showing. */
  private toggleSummaryPanel(): void {
    if (this.assistantKind === 'summary') {
      this.closeAssistantPanel();
      return;
    }
    const info = this.videoInfo?.();
    if (!info || this.cues.length === 0 || this.generating) return;
    if (this.summary?.cues !== this.cues) {
      this.summary = { cues: this.cues, cut: null, history: [], totalCost: null };
    }
    const state = this.summary;
    const size = measureTranscript(toTranscriptCues(state.cues));
    if (size.fitCount >= state.cues.length || state.cut !== null) {
      this.openSummary(info, state);
      return;
    }
    const pick = (cut: boolean) => () => {
      state.cut = cut;
      this.openSummary(info, state);
    };
    const cutAt = formatClock(state.cues[Math.max(0, size.fitCount - 1)]!.end);
    this.openAssistantPanel('summary', this.activeIndex, {
      title: 'Summary',
      icon: 'sparkles',
      choice: {
        message:
          `This transcript is long: about ${thousands(size.chars)} characters ` +
          `(≈ ${thousands(size.tokens)} tokens). Summaries normally send up to ` +
          `${thousands(SUMMARY_MAX_CHARS)}.`,
        options: [
          { label: 'Cancel', pick: () => this.assistantPanel.cancel() },
          { label: `Send first ${thousands(SUMMARY_MAX_CHARS)} (to ${cutAt})`, primary: true, pick: pick(true) },
          { label: 'Send all', pick: pick(false) },
        ],
      },
    });
  }

  private openSummary(info: VideoInfo, state: SummaryState): void {
    const context = summaryContextFromCues(state.cues, info, state.cut === true);
    const end = formatClock(state.cues[state.cues.length - 1]!.end);
    this.openAssistantPanel('summary', this.activeIndex, {
      title: 'Summary',
      icon: 'sparkles',
      meta: context.cutAtMs === null ? 'whole video' : '',
      notice:
        context.cutAtMs === null
          ? undefined
          : `⚠ Transcript too long: this summary only covers the video up to ` +
            `${formatClock(context.cutAtMs)} (of ${end}).`,
      regenerate: true,
      history: state.history,
      totalCost: state.totalCost,
      start: (history, question) => ({ type: 'summarize', request: { context, history, question } }),
      onThread: (history, totalCost) => {
        state.history = history;
        state.totalCost = totalCost;
      },
    });
  }

  /** focusRow: the cue to keep in view above the panel (the list shrinks). */
  private openAssistantPanel(
    kind: 'explain' | 'summary',
    focusRow: number,
    options: Omit<AssistantPanelOptions, 'onClose'>,
  ): void {
    this.cancelCaptureEditor();
    this.host.classList.add('m2-assisting');
    if (focusRow >= 0) this.centerRow(focusRow, 'instant');
    this.assistantKind = kind;
    this.assistantPanel.open({
      ...options,
      onClose: () => {
        this.host.classList.remove('m2-assisting');
        this.assistantKind = null;
      },
    });
  }

  closeAssistantPanel(): void {
    this.assistantPanel.close();
    this.host.classList.remove('m2-assisting');
    this.assistantKind = null;
  }

  private renderSummarizeButton(): void {
    const el = this.summarizeEl;
    el.disabled = this.cues.length === 0 || this.generating;
    el.title =
      this.cues.length === 0
        ? 'No subtitles to summarize'
        : this.generating
          ? 'Available when generation finishes'
          : 'Summarize this video';
  }

  showCaptureEditor(options: CaptureEditorOptions): void {
    this.closeAssistantPanel();
    this.host.classList.add('m2-editing');
    if (this.activeIndex >= 0) this.centerRow(this.activeIndex, 'instant');
    this.captureEditor.open({
      ...options,
      onConfirm: async (draft) => {
        const shouldClose = await options.onConfirm(draft);
        if (shouldClose) this.host.classList.remove('m2-editing');
        return shouldClose;
      },
      onCancel: () => {
        this.host.classList.remove('m2-editing');
        options.onCancel();
      },
    });
  }

  closeCaptureEditor(): void {
    this.captureEditor.close();
    this.host.classList.remove('m2-editing');
  }

  cancelCaptureEditor(): void {
    if (this.captureEditor.isOpen) this.captureEditor.cancel();
  }

  private centerRow(i: number, behavior: ScrollBehavior = 'smooth'): void {
    const row = this.rows[i];
    if (!row) return;
    // offsetTop is relative to .m2-list (position: relative).
    const top = row.offsetTop - this.listEl.clientHeight / 2 + row.offsetHeight / 2;
    this.listEl.scrollTo({ top: Math.max(0, top), behavior });
  }

  private async copySubtitles(): Promise<void> {
    const text = this.cues
      .map((cue) => cue.text.replace(/[\r\n]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
    if (!text) return;

    try {
      await writeClipboard(text);
      window.clearTimeout(this.copyResetTimeout);
      setButtonContent(this.copyEl, 'check');
      this.copyResetTimeout = window.setTimeout(() => setButtonContent(this.copyEl, 'copy'), 1500);
      showToast(`Copied ${this.cues.length} subtitle lines`);
    } catch {
      showToast('Could not copy subtitles to the clipboard.', 'error');
    }
  }

  private updateChip(): void {
    const span = this.selectionSpan();
    if (!span) {
      this.hideChip();
      return;
    }
    const sel = window.getSelection();
    const rect = sel!.getRangeAt(0).getBoundingClientRect();
    this.chipSpan = span;
    this.chipAdjustEl.title =
      span.from === span.to
        ? 'Adjust audio and screenshot timing for this selection'
        : `Adjust audio and screenshot timing for ${span.to - span.from + 1} lines`;
    this.chipEl.style.left = `${rect.left + rect.width / 2}px`;
    this.chipEl.style.top = `${rect.bottom + 8}px`;
    this.chipEl.style.display = 'flex';
  }

  /** The chip's selection span; hides the chip and clears the selection. */
  private takeChipSpan(): SidebarMineRequest | null {
    const span = this.chipSpan;
    this.hideChip();
    window.getSelection()?.removeAllRanges();
    return span;
  }

  private hideChip(): void {
    this.chipSpan = null;
    this.chipEl.style.display = 'none';
  }

  /** Cue span and endpoint offsets for any non-empty subtitle text selection. */
  private selectionSpan(): SidebarMineRequest | null {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    if (sel.toString().trim().length === 0) return null;
    const range = sel.getRangeAt(0);
    const textElement = (node: Node | null): HTMLElement | null => {
      const el = node instanceof Element ? node : (node?.parentElement ?? null);
      const text = el?.closest<HTMLElement>('.m2-text') ?? null;
      return text && this.listEl.contains(text) ? text : null;
    };
    const startText = textElement(range.startContainer);
    const endText = textElement(range.endContainer);
    if (!startText || !endText) return null;
    const startRow = startText.closest<HTMLElement>('.m2-row');
    const endRow = endText.closest<HTMLElement>('.m2-row');
    if (!startRow || !endRow) return null;
    const from = Number(startRow.dataset.i);
    const to = Number(endRow.dataset.i);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) return null;
    return {
      from,
      to,
      mode: 'update',
      selText: sel.toString().trim(),
      adjust: true,
      startOffset: offsetWithin(startText, range.startContainer, range.startOffset),
      endOffset: offsetWithin(endText, range.endContainer, range.endOffset),
    };
  }
}

/** Words the query may mean; none if the background can't be asked (the
 * extension was reloaded under this page). Kana folding still works then. */
async function expandQuery(query: string): Promise<LooseWord[]> {
  const request: M2ExpandQueryRequest = { type: 'm2-expand-query', query };
  const response = (await browser.runtime.sendMessage(request).catch(() => null)) as M2ExpandQueryResponse | null;
  return response?.ok ? response.words : [];
}

/** Judged by the cues, not the track's language code, which Whisper and some
 * sites leave out. */
export function mostlyJapanese(cues: SubtitleCue[]): boolean {
  const withKana = cues.filter((cue) => /[ぁ-んァ-ヺ]/.test(cue.text)).length;
  return withKana > 0 && withKana >= cues.length / 4;
}

async function writeClipboard(text: string): Promise<void> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Fall back for browsers that expose Clipboard API but deny it to content scripts.
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  Object.assign(textarea.style, {
    position: 'fixed',
    left: '-9999px',
    opacity: '0',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Clipboard copy failed');
}

function offsetWithin(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  try {
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return 0;
  }
}

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${m}:${String(s).padStart(2, '0')}`;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : mmss;
}

interface SidebarMatch extends SearchMatch {
  exact: boolean;
}

interface SummaryState {
  cues: SubtitleCue[];
  /** The learner's answer to the over-budget question; null = not asked. */
  cut: boolean | null;
  history: AssistantTurn[];
  totalCost: number | null;
}

/** 412345 → '412k'. */
function thousands(n: number): string {
  return n < 1000 ? String(n) : `${Math.round(n / 1000)}k`;
}
