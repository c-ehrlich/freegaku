# Freegaku — YouTube/Netflix subtitle mining extension

(Repo/package namespace is still `migaku2`; “Freegaku” is the product name.)

A small Chrome (MV3) extension for mining Anki cards from YouTube videos, tuned to one
person's workflow. Inspired by Migaku's Subtitle Browser, built on techniques proven by
asbplayer and Animebook.

## Core user flow

1. Open a YouTube video. The extension discovers subtitle tracks (manual and
   auto-generated/ASR) and shows a **sidebar** to the right of the video: one row per
   subtitle line, auto-scrolling with playback, active line highlighted, click to seek.
   An **overlay** renders the current line over the video (Yomitan-scannable).
2. Mine a word from the sidebar or overlay text with **Yomitan** as usual (fills Word,
   Reading, Pitch, Glossary, Sentence on a `MINING: 単語` / `MINING: 文法` note).
3. Click **+** on the line for a one-step add, or drag-select text within/across lines
   and click **Adjust & add** to set the audio range, preview it, and choose a screenshot
   frame within that range. The range can reach past the selection, for subtitles that are
   out of sync: through whole neighboring lines until there are at least 5 s on each side,
   and at most 10 s. The sentence stays the selected line(s). The extension captures
   sentence audio and a screenshot, finds the newest MINING note via AnkiConnect, asks for
   confirmation if the line does not contain the note's word in any spelling or conjugation
   (matched as in loose search), and fills:
   - `Sentence-Audio` — `[sound:...]` MP3 clip of the selected span (± padding)
   - `Image` — video frame from the middle of the span (JPEG)
   - `Sentence` — text of the selected line(s), re-applying Yomitan's bold markup
     around the mined word (asbplayer's `inheritHtmlMarkup` trick)
   - `Origin` — video title, channel, timestamped URL
4. Toast confirms; Anki's card browser is pointed at the note.

### Secondary flow: quick Basic cards (non-Japanese lines)

Occasionally mine an English (or other) sentence: a secondary action on a line
(modifier-click on +) creates a **new note** with the `Basic` note type via `addNote`,
in the same deck as the Japanese cards. Front = word/selection (small inline prompt,
prefilled from text selection); Back = sentence + audio + image + origin. Kept on
`Basic` so it never pollutes MINING stats. (Details to refine when implemented.)

## Settled decisions

| Topic | Decision |
|---|---|
| Anki integration | **Update-last only** via AnkiConnect (localhost:8765), from the service worker. Newest-note query filtered to the MINING note types (`added:2 is:new`, max note id) so it can never hit an unrelated card. Plus the standalone Basic-card flow above. |
| Yomitan | No direct integration. Yomitan scans our DOM text; its own AnkiConnect config creates the card. We only enrich it. |
| Languages | Japanese-tuned defaults; Basic-card flow for anything else. |
| ASR captions | Keep YouTube's own line segmentation (`fmt=srv3`), clamp rolling-caption overlaps (asbplayer's trick). No sentence-merge heuristics. |
| UI | Sidebar (docked in visible `#secondary`, with a floating fallback) **and** on-video overlay. Independently toggleable: **Alt+S** overlay, browser-level **Alt+T** sidebar. Toggle state remembered globally (`chrome.storage.local`). |
| Audio | Replay the span in real time, record via `video.captureStream()` + MediaRecorder (opus/webm), encode to **MP3** (mobile Anki compatibility). Audible replay, resume playback position after. Default padding ±0.5 s, configurable. |
| Screenshot | Canvas `drawImage` on the `<video>` (no DRM on YouTube), JPEG q≈0.9, at span midpoint, after `seeked` + `requestVideoFrameCallback`. |
| Media files | `storeMediaFile` with `deleteExisting: false` + random suffix; write `[sound:...]` / `<img>` refs into fields via `updateNoteFields`. Blank-then-show `guiBrowse` dance to avoid the open-browser update bug (AnkiConnect #82). |
| Repo | Turborepo + pnpm workspaces. Chrome-only. TypeScript + WXT for the extension, vanilla DOM UI in Shadow DOM (no framework). |

## Caption acquisition (the fragile part)

YouTube caption URLs increasingly require a PO token (`pot=`); URLs built from
`ytInitialPlayerResponse` alone often return empty 200s. Three-tier fallback, same as
asbplayer:

1. **Live player state** (primary): in a MAIN-world content script, poll
   `document.querySelector('#movie_player').getAudioTrack().captionTracks` until track
   URLs carry `pot=`. The player's own URLs are always valid.
2. **ANDROID InnerTube client**: POST `/youtubei/v1/player` with
   `clientName: 'ANDROID'`; its caption URLs currently need no POT.
3. *(later, if needed)* sessionStorage POT decode, and/or a **Cloudflare Worker** that
   downloads audio and runs ASR server-side (Migaku's approach) — the monorepo exists
   so this can slot in as `apps/worker` without restructuring.

Tracks are fetched as `fmt=srv3` (word-level `<s>` timing available in ASR tracks) from
the isolated content script (same-origin on youtube.com). Auto-translated tracks via
`tlang=` are possible later.

## Monorepo layout

```
apps/
  extension/     WXT Chrome extension (MV3)
packages/
  subtitles/     Pure-TS caption parsing (srv3/json3 → cues). No DOM/Node APIs, so a
                 future Cloudflare Worker can reuse it.
apps/worker/     (future) CF Worker: yt-dlp-style audio grab + server-side ASR fallback.
```

## Extension architecture

- `youtube-main.content.ts` — MAIN world, `document_start`, youtube.com/watch|shorts|embed.
  Discovers caption tracks (tiers 1–2), watches SPA navigation (`yt-navigate-finish` +
  video-id polling belt-and-braces), posts `{videoId, tracks[]}` to the isolated world
  via CustomEvent.
- `youtube.content.ts` — isolated world. Fetches + parses the chosen track, renders
  sidebar + overlay (Shadow DOM), syncs to `video.timeupdate`, handles seeks, selection,
  hotkeys, capture orchestration. Relays Anki calls to the service worker.
- `background.ts` — AnkiConnect client (extension-origin fetch), MP3 encoding worker
  host if needed, settings.
- `options/` — padding, deck/model filter, hotkeys, image quality (later milestone).

## Milestones

1. **Read** ✅: track discovery → sidebar with centered auto-scroll (pauses while
   video paused/hovering, recenters on resume)/active-line/click-to-seek, track
   picker, Alt+T. Automatic InnerTube fallback when player URLs return empty
   (POT enforcement) — validated live.
   Search row: exact matches highlighted in place (CSS Custom Highlight API, so
   cue text nodes stay whole for Yomitan and selection offsets), never filtered,
   since a drag across filtered rows would mine the hidden ones. Playback
   auto-scroll pauses while stepping through matches and resumes on seek or close.
   Loose search expands the query, not the transcript: the background looks the
   query up in a JMdict word list (undoing conjugation), and the sidebar matches
   every spelling and conjugation of those words. No tokenizer: its dictionary
   would be ~17 MB, and it segments auto-captions unreliably. Exact is the
   default; it says how many more matches loose would find.
2. **Overlay** ✅: current-line overlay in #movie_player, Alt+S, states persisted.
3. **Mine** ✅: per-row ＋ button + multi-line selection chip; captureStream+
   MediaRecorder replay capture, lamejs MP3, canvas screenshot at span midpoint;
   AnkiConnect update-last (note-type-filtered) with field-existence checks,
   markup inheritance, guiBrowse dance, toasts. E2E-verified against real Anki.
4. **Basic cards** ✅: Alt+click ＋/chip → Front prompt (selection-prefilled, Esc
   cancels pre-capture) → `addNote` Basic in the 日本語 deck, Back = sentence +
   audio + image + origin, tagged `m2`. E2E-verified.
5. **Polish** ✅: options page (padding, deck/note types, hotkeys), error surfaces.
6. **Netflix** ✅: manifest interception (WebVTT profile + showAllSubDubTracks,
   rename-tolerant), player-API seek bridge + preciseSeeking hack, LR-style
   right sidebar (player shrunk via CSS), overlay, mining via tabCapture +
   offscreen doc (audio) and captureVisibleTab + DPR crop (screenshot, Netflix
   chrome hidden during shot). Alt+M command = mine current line AND grants
   the activeTab permission tab capture requires (one press per browser
   session unlocks the ＋ buttons too). Verified live against real Netflix
   (ja CC track, episodic metadata in Origin). See docs/netflix.md.
7. **Whisper generation** ✅: sidebar waveform button generates subtitles for videos
   without any — rolling 30s playback-capture chunks (captureStream / tabCapture)
   → 16kHz WAV → apps/worker (local wrangler dev; OpenAI Whisper, MOCK_ASR test
   mode) → progressive cues, cached per video, minable like any track. YouTube
   fast mode (2x muted). Direct googlevideo audio download is NOT viable (GVS
   POT enforcement — 403 on all InnerTube clients, verified 2026-07).
8. **Explain** ✅: selection chip Explain → panel docked in the sidebar;
   streams an explanation from OpenRouter (user's key/model/language in
   settings) with follow-ups, copy and cost. Context = video details + the
   transcript up to 20 cues past the selection (spoiler-safe, prompt-cached);
   auto-generated transcripts are flagged at the top of the prompt. 4989 gets
   the same via protocol v4 (explain / explain-delta / explain-cancel), with
   the relay still answering v3 pages.
9. **Summary** ✅: the sparkle button in the sidebar header (YouTube, Netflix, YouGlish; not
   4989) → the same docked panel, generating immediately from the whole
   transcript (spoilers included) with its own model setting. Prompt is
   English for `en`, Japanese for `ja`, else English asking for the
   transcript's language: one-sentence answer to the title, then a few short
   bullets (under a minute to read). Follow-ups and ↻ Regenerate; the thread
   lives in memory until the cues change. Disabled while Whisper is
   generating. Over 250k characters the panel asks first: cancel, send the
   first 250k (a banner says where it stops) or send all (token estimate
   shown). Explain and Summary share one OpenRouter port (`m2-assistant`).
10. **Player** ✅: `apps/player`, a web page for local files. A page and not an
   extension page, because Yomitan can't scan those. It imports the sidebar
   from `apps/extension/src/lib` and gives it a stand-in `browser` global
   (`src/bridge.ts`, like the lab's), which relays Anki, settings and OpenRouter calls
   to `player.content.ts` over postMessage (allowlisted messages and origins).
   Embedded subtitles: own Matroska/MP4 readers in `packages/subtitles`. Lines
   are spread through the whole MKV, but muxers list them in the Cues index, so
   reading them takes milliseconds; without an index the whole file is scanned
   (3.4 GB in about 3 s from SSD), filling the sidebar as it goes.
   Playback: `<video>` directly when it can play the wanted audio track.
   Otherwise Mediabunny copies the video into fragmented MP4 for Media Source
   Extensions with the chosen audio, converting AC-3/DTS/TrueHD to Opus.
   Mining cuts audio and frame from the file, without a replay; replaying
   (as on YouTube) is the fallback.

## Known risks

- All YouTube surfaces used are unofficial (`#movie_player` API, InnerTube, `yt-navigate-finish`,
  srv3). Expect breakage; keep acquisition code isolated behind one interface.
- `updateNoteFields` silently fails if the note is open in Anki's browser → guiBrowse dance.
- "Newest note" races (sync, AnkiDroid): mitigated by note-type filter + `is:new`.
- tabCapture not needed (captureStream suffices on YouTube; no DRM).
