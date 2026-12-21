# Freegaku

![Freegaku on YouTube: subtitle sidebar with Japanese auto-generated captions, the current line highlighted, and a per-line ＋ button for mining to Anki](docs/screenshot.jpg)

A Chrome (MV3) extension for mining Anki cards from **YouTube** and **Netflix**:
a subtitle sidebar next to the video (works with real and auto-generated
captions), click a line's **＋** to attach the sentence audio, a screenshot,
the sentence text, and a source link to the Anki card you just created with
[Yomitan](https://yomitan.wiki). See [SPEC.md](SPEC.md) for the full design and
[docs/netflix.md](docs/netflix.md) for the Netflix internals.

## From clone to installed extension

### Prerequisites

- **Node.js ≥ 20** and **pnpm** (`corepack enable` gives you pnpm)
- **Anki** with the **AnkiConnect** add-on (code `2055492159`), running while you mine
- **Yomitan** for the main workflow (Freegaku enriches the note Yomitan creates)

### 1. Build

```sh
git clone https://github.com/c-ehrlich/freegaku.git
cd freegaku
pnpm install
pnpm build
```

This emits the extension to `apps/extension/dist/chrome-mv3/` — the folder you
load in the next step. (`dist/` is not checked in; nothing to load until you
build.)

### 2. Install (Chrome / Brave / any Chromium)

1. Open `chrome://extensions` (or `brave://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `apps/extension/dist/chrome-mv3` (created
   by the build step above).

After pulling changes: `pnpm build`, then click the **↻ reload** button on the
extension's card (the browser caches the manifest until you do).

### Configure

Right-click the Freegaku toolbar icon → **Options** (opens in a tab):

- **Anki** — AnkiConnect URL + connection test.
- **Card mapping** — per note type, choose which Anki field receives the
  sentence audio / image / sentence text / origin. The ＋ button updates the
  newest note of one of these types.
- **Quick cards** — deck + note type for standalone cards (Front = text you
  type, Back = sentence + audio + screenshot + origin).
- **Hotkeys / Capture** — toggle keys, audio padding, screenshot size.

### Use

| Action | How |
|---|---|
| Toggle sidebar / overlay | `Alt+T` / `Alt+S` |
| Search the subtitles | magnifier button in the sidebar; `Enter` / `Shift+Enter` for next / previous, `Esc` to close. Finds words split across lines. On Japanese subtitles, **Loose** also finds other forms of the word: kana or kanji, any conjugation (`かう` finds 買いました). Jumping only scrolls; click a line to play from it |
| Mine a line | mine the word with Yomitan (hover text in the sidebar), then click the line's **＋** |
| Mine current line | `Alt+M` (rebindable at `chrome://extensions/shortcuts`) |
| Precisely mine selected text | drag-select within one line or across lines → **Adjust & add** → trim audio and choose the screenshot frame |
| Quick standalone card | `Alt`+click a **＋** |

The row **＋** remains a one-step add using the configured padding and midpoint
screenshot. The timing editor opens only after a text drag-selection.

**Netflix:** press `Alt+M` once per browser session before mining — tab
capture (how audio is recorded under DRM) requires that one explicit
invocation; after it, the ＋ buttons work normally.

## Player for video files

`apps/player` is a web page that plays videos from your computer with the same
sidebar: search, Explain, Summary and mining. Files are never uploaded.

**https://c-ehrlich.github.io/freegaku/** is published from `main`. To run it yourself:

```sh
pnpm --filter @migaku2/player start    # builds, then serves http://localhost:4990
```

Drop in a video, or a video and its subtitle files together. Making cards and
Explain go through the extension, so build and reload that too. Anki settings and
the OpenRouter key stay in the extension; the page can ask it to make a card or
an explanation, but never sees the key. The extension answers only the
addresses in `PLAYER_URLS` (`apps/extension/src/lib/player-bridge.ts`); add
yours there to host the player elsewhere.

- **Subtitles** inside MKV, WebM and MP4 files are found by themselves, Japanese
  first. `.ass`, `.ssa`, `.srt` and `.vtt` files work too, in UTF-8, UTF-16,
  Shift JIS or EUC-JP. The stopwatch button shifts subtitles that are out of step.
  Image subtitles (PGS from Blu-rays, VobSub from DVDs) can't be read.
- **Video:** what Chrome can decode (H.264, VP9, AV1, and HEVC where the graphics
  card supports it) in MP4, MKV, WebM or TS. Not AVI.
- **Audio:** all tracks can be chosen, including AC-3, E-AC-3, DTS and TrueHD.

| Key | Action |
|---|---|
| `Space` | Play or pause |
| `←` / `→` | Back or forward 5 seconds |
| `Shift+←` / `Shift+→` | Previous or next line |
| `R` | Replay the current line |
| `↑` / `↓`, `M` | Volume, mute |
| `F`, `O` | Full screen, open files |
| `Alt+T` / `Alt+S` / `Alt+M` | Sidebar, overlay, mine the current line |

## Development

```sh
pnpm dev          # dev build + auto-launched browser (see note below)
pnpm test         # subtitle parser tests (vitest)
pnpm typecheck
```

`pnpm dev` launches a browser via `web-ext`. Branded Chrome ≥ 137 removed
`--load-extension`, so point it at Chrome for Testing with a (gitignored)
`apps/extension/web-ext.config.ts`:

```ts
import { resolve } from 'node:path';
import { defineWebExtConfig } from 'wxt';

export default defineWebExtConfig({
  binaries: {
    chrome: '/path/to/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  },
  chromiumProfile: resolve('.chrome-profile'),
  keepProfileChanges: true,
});
```

(Install Chrome for Testing with
`npx @puppeteer/browsers install chrome@stable`.) Loading the production build
unpacked into your everyday browser works fine without any of this.

### UI lab

`apps/extension/lab/` renders the real in-page UI and options page with mocked
data (a real YouTube transcript window, canned AI answers, fake AnkiConnect),
so you can look at every state without Anki, a key, or a live video:

```sh
cd apps/extension
pnpm lab                         # browse http://localhost:5199/?scene=explain&theme=light
pnpm lab:shoot                   # screenshot every scene → lab/shots/base/
pnpm lab:shoot --style=<name>    # try a variant: lab/directions/<name>.css overriding the tokens
pnpm lab:gallery                 # lab/shots/index.html, all sets side by side
pnpm build && pnpm lab:real "https://www.youtube.com/watch?v=…"   # real extension on a real page
```

Scenes are listed at the top of `lab/main.ts` and `lab/shoot.ts`.

## Layout

```
apps/extension/      WXT MV3 extension (content scripts, background, options UI)
apps/player/         Web player for video files (Vite), sharing the extension's sidebar
apps/extension/lab/  UI lab: mocked scenes + Playwright screenshots
packages/subtitles/  Pure-TS subtitle parsers (srv3, WebVTT, SRT, ASS, tracks inside MKV/MP4) + exact search
packages/japanese/   Loose search: word list, conjugation, matching
docs/netflix.md      How the Netflix integration works + fragility notes
SPEC.md              Full product/architecture spec
```

## Credits

Loose search uses a word list derived from [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project),
the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/),
used in conformance with the Group's [licence](https://www.edrdg.org/edrdg/licence.html)
(CC BY-SA 4.0), via [jmdict-simplified](https://github.com/scriptin/jmdict-simplified).
Rebuild it with `pnpm --filter @migaku2/japanese build-lexicon`.
