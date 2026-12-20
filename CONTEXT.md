# Freegaku

A browser extension for mining Japanese from video (YouTube, Netflix, YouGlish, 4989) into Anki, and for understanding what is being said.

## Language

### Source material

**Cue**:
One timed subtitle line.
_Avoid_: Line (in code), caption, subtitle

**Transcript**:
The full ordered list of cues for the video currently playing, whether from a site track, Whisper generation, or a 4989 script.
_Avoid_: Subtitles (for the whole list), captions

**Auto-generated transcript**:
A transcript produced by speech recognition (YouTube auto-captions or Whisper generation) rather than written by a person, so it may contain mis-transcriptions.
_Avoid_: ASR track (outside code), auto subs

**Selection**:
Text the learner highlighted within the transcript, spanning one or more cues, with character offsets into the first and last cue.
_Avoid_: Highlight, span

### Searching

**Match**:
One place in the transcript where the learner's search text occurs. A match may span cues, because auto-generated transcripts break mid-word.
_Avoid_: Hit, result

**Exact match**:
A match of the same characters, ignoring only character width, letter case, spacing in Japanese, and line breaks.
_Avoid_: Strict match

**Loose match**:
A match of any form of a word the search text may mean: another spelling (kana or kanji) or another conjugation. Every exact match is also a loose match. Only for Japanese transcripts.
_Avoid_: Fuzzy match (nothing is approximate)

### Mining

**Capture editor**:
The panel opened by "Adjust & add" for tuning a capture's audio range and screenshot frame before it goes into Anki.
_Avoid_: Anki panel, adjust panel

### Explaining

**Explanation**:
An LLM-written answer about why a selection is said the way it is, grounded in the transcript and the video's metadata. Throwaway: it is not stored or added to cards.
_Avoid_: Translation, definition, gloss

**Explain panel**:
The panel opened by "Explain", where the learner can optionally say what they want explained, then read the explanation and ask follow-ups.
_Avoid_: Explain popover, chat

**Follow-up**:
A further question asked in the explain panel or summary panel that continues the same thread. An explanation thread ends when its panel closes; a summary thread lasts until the learner leaves the video.

### Summarizing

**Summary**:
A short LLM-written digest of the whole transcript, in the transcript's language, that opens by answering the question the title poses (or stating the main point) and takes under a minute to read. Unlike an explanation it covers the whole video, spoilers included. Kept only while the learner stays on the video; never stored.
_Avoid_: Recap, synopsis, TL;DR

**Summary panel**:
The panel opened by the sparkle header button, showing the summary and taking follow-ups.
_Avoid_: Summary popover, chat
