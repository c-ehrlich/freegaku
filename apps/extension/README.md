# Freegaku extension

Adds a subtitle sidebar to YouTube and Netflix, and makes Anki cards from the
lines you pick. The [web player](https://c-ehrlich.github.io/freegaku/) for your
own video files uses it for cards, Explain and Summary.

It isn't in the Chrome Web Store, so you build it once and load it yourself.

## What you need

- Chrome, Brave, Edge or another Chromium browser
- [Git](https://git-scm.com/downloads) and [Node.js](https://nodejs.org) 22.12 or newer
- pnpm: `npm install --global pnpm@8`
- For cards: [Anki](https://apps.ankiweb.net) with the
  [AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on (code
  `2055492159`), and [Yomitan](https://yomitan.wiki) to create the cards Freegaku
  adds audio and pictures to

## Install

1. Download and build it:

   ```sh
   git clone https://github.com/c-ehrlich/freegaku.git
   cd freegaku
   pnpm install
   pnpm build
   ```

2. Open `chrome://extensions` (`brave://extensions`, `edge://extensions`) and turn
   on **Developer mode**.
3. Click **Load unpacked** and choose the folder `apps/extension/dist/chrome-mv3`
   inside `freegaku`. The browser runs the extension from there, so keep it.
4. Reload any YouTube, Netflix or player tabs that were already open.

## Set up

Right-click the Freegaku toolbar icon → **Options**. With Anki running:

- **Anki**: test the connection.
- **Card mapping**: for each note type, choose which fields get the sentence
  audio, image, sentence text and origin. The ＋ button updates the newest note of
  one of these types.
- **Quick cards**: deck and note type for standalone cards (front = text you type,
  back = sentence, audio, screenshot and origin).
- **Hotkeys / Capture**: toggle keys, audio padding, screenshot size.
- **AI** (optional): an [OpenRouter](https://openrouter.ai/keys) key for Explain
  and Summary. You pay OpenRouter for what you use.

Then see [how to use it](../../README.md#use).

## Update

```sh
git pull
pnpm install
pnpm build
```

Click **↻** on Freegaku's card in `chrome://extensions`, then reload your tabs.

## If something doesn't work

- **The player says it needs the extension:** update it as above. Versions from
  before the player existed don't connect to it.
- **Anki can't be reached:** check that Anki is open and AnkiConnect is installed,
  then run the connection test in Options.
- **Netflix won't record:** press `Alt+M` once per browser session first.
