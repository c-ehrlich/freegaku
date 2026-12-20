import { guardFocus, isolateKeys } from './focus-guard';
import { setButtonContent } from './ui/icons';

// Colors for ::highlight() come from the tokens; only these few properties
// apply to highlights (no padding, no radius).
export const SEARCH_CSS = `
#m2-sidebar .m2-search {
  display: flex;
  align-items: center;
  gap: 2px;
  margin: 4px 8px 4px 12px;
}
#m2-sidebar .m2-search-field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  height: 32px;
  margin-right: 4px;
  padding: 0 10px;
  border: 1px solid var(--m2-input);
  border-radius: var(--m2-radius-sm);
  transition: border-color 0.12s, box-shadow 0.12s;
}
#m2-sidebar .m2-search-field:focus-within {
  border-color: var(--m2-primary);
  box-shadow: 0 0 0 3px var(--m2-primary-soft);
}
#m2-sidebar .m2-search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: none;
  box-shadow: none;
  color: inherit;
  font: 14px/1.4 var(--m2-font-cue);
}
#m2-sidebar .m2-search-input::placeholder {
  color: var(--m2-muted-fg);
}
#m2-sidebar .m2-search-count {
  flex: none;
  padding-left: 8px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--m2-muted-fg);
}
#m2-sidebar .m2-text::highlight(m2-search) {
  background-color: var(--m2-match);
}
#m2-sidebar .m2-text::highlight(m2-search-current) {
  background-color: var(--m2-match-current);
  color: var(--m2-match-current-fg);
}
`;

/** The search row: input, match counter, previous/next, close. Knows nothing
 * about cues; the sidebar does the matching. */
export class SearchBar {
  readonly host: HTMLElement;
  private readonly inputEl: HTMLInputElement;
  private readonly countEl: HTMLElement;
  private readonly prevEl: HTMLButtonElement;
  private readonly nextEl: HTMLButtonElement;

  onQuery?: (query: string) => void;
  /** Go to the next (1) or previous (-1) match. */
  onStep?: (direction: 1 | -1) => void;
  onClose?: () => void;

  constructor() {
    this.host = document.createElement('div');
    this.host.className = 'm2-search';
    this.host.role = 'search';
    this.host.hidden = true;
    isolateKeys(this.host);

    this.inputEl = document.createElement('input');
    this.inputEl.className = 'm2-search-input';
    this.inputEl.type = 'text';
    this.inputEl.placeholder = 'Search subtitles';
    this.inputEl.ariaLabel = 'Search subtitles';
    this.inputEl.autocomplete = 'off';
    this.inputEl.spellcheck = false;
    // While an IME is composing, the value is half-converted romaji.
    this.inputEl.addEventListener('input', (e) => {
      if (!(e as InputEvent).isComposing) this.onQuery?.(this.query);
    });
    this.inputEl.addEventListener('compositionend', () => this.onQuery?.(this.query));
    this.host.addEventListener('keydown', (e) => {
      // Enter and Esc belong to the IME until it is done (229: Safari-style
      // keydown that arrives just after compositionend).
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        this.onClose?.();
      } else if (e.key === 'Enter' && e.target === this.inputEl) {
        e.preventDefault();
        this.onStep?.(e.shiftKey ? -1 : 1);
      }
    });
    guardFocus(this.inputEl, () => this.isOpen);

    this.countEl = document.createElement('span');
    this.countEl.className = 'm2-search-count';
    this.countEl.role = 'status';
    const field = document.createElement('div');
    field.className = 'm2-search-field';
    field.append(this.inputEl, this.countEl);

    this.prevEl = iconButton('chevronUp', 'Previous match (Shift+Enter)', () => this.onStep?.(-1));
    this.nextEl = iconButton('chevronDown', 'Next match (Enter)', () => this.onStep?.(1));
    const close = iconButton('x', 'Close search (Esc)', () => this.onClose?.());
    this.host.append(field, this.prevEl, this.nextEl, close);
    this.setCount(0, 0);
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  get query(): string {
    return this.inputEl.value.trim();
  }

  /** Show the bar with the last query selected, ready to be typed over. */
  open(): void {
    this.host.hidden = false;
    this.inputEl.focus({ preventScroll: true });
    this.inputEl.select();
  }

  close(): void {
    this.host.hidden = true; // first, so guardFocus lets go
    this.inputEl.blur();
  }

  /** current is 1-based; total 0 with a query reads as "0/0". */
  setCount(current: number, total: number): void {
    this.countEl.textContent = this.query ? `${current}/${total}` : '';
    this.prevEl.disabled = this.nextEl.disabled = total === 0;
  }
}

function iconButton(
  name: Parameters<typeof setButtonContent>[1],
  title: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'm2-icon-btn';
  setButtonContent(button, name);
  button.title = title;
  button.ariaLabel = title;
  button.addEventListener('click', onClick);
  return button;
}
