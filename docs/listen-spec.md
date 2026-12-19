# Listen: read the article aloud

Status: released in 1.2.0. Paragraph navigation (player bar, ← / →, Read
from here) built on `feature/listen-navigation`, target release 1.3.0.

## Goal

Inside reader view, MINT reads the article aloud with a voice installed on the
user's computer. The user picks the speed and the voice, and can follow along
with a highlight on the paragraph being read.

## Privacy (non-negotiable)

- Only voices with `localService === true` are ever used. Chrome's online
  "Google …" voices send the text to Google, so they are never listed and
  never spoken with.
- `speak()` is only called with `utterance.voice` set explicitly to a local
  voice. Leaving the voice unset would let Chrome choose, possibly an online
  voice. This rule lives in one function in `speech.js` and is unit-tested.
- If no local voice exists for the article's language, MINT does not speak.
  It says so and explains how to add a voice.
- No new permissions. `speechSynthesis` and `chrome.i18n.detectLanguage` both
  run on the device. `store/PRIVACY.md` keeps its promise unchanged.

## Language

1. `chrome.i18n.detectLanguage()` on the first few thousand characters of the
   article. Used when it reports a reliable result.
2. Otherwise the page's declared language (`article.lang`, `<html lang>`).
3. Otherwise the browser's language.

Voices are matched on the primary language (`en`, `fr`); the region (`en-GB`)
is a preference, not a requirement. One language per article.

## Voice choice

When the user hasn't chosen a voice for the language, MINT ranks the local
voices for that language:

1. quality: names containing "(Premium)", then "(Enhanced)", then standard
   voices, then older robotic ones (Fred, Kathy, the "Eloquence" voices such
   as Eddy or Flo);
2. then the user's region (from the browser language), else the page's
   (`en-GB`): a UK reader on a stock Mac gets Daniel rather than Samantha;
3. then the system default voice;
4. then by name.

macOS sound-effect voices (Bubbles, Zarvox, Bad News…) are never offered.

A voice the user picks is remembered **per language** (`en` → Ava, `fr` →
Amélie). A remembered voice that is no longer installed falls back to the
rule above.

## Controls

- **Play/pause button** in the toolbar, left of Aa. Its label says what it
  does: "Listen (P)" / "Pause (P)".
- **P** toggles play/pause. Plain P only: ignored with Ctrl, Cmd, Alt or
  Shift held, on key repeat, and while a select or text field has focus.
  Cmd/Ctrl+P keeps printing. Space keeps scrolling the page.
- **Listen section** in the Aa panel:
  - Speed: 0.75×, 1×, 1.25×, 1.5×, 1.75×, 2× (default 1×).
  - Voice: local voices for the article's language.
  - "Highlight while reading": on by default.
  - "Want a more natural voice?": expands steps for the user's system.
- Play starts at the first paragraph visible on screen (the title if at the
  top). Pause, then play, continues from the same sentence. When the article
  ends, the next play starts over.
- **Player bar** (1.3.0), at the bottom of the reader while Listen is
  playing or paused, hidden when idle (before the first play, after Stop,
  after the end): previous paragraph, play/pause, next paragraph, the
  position ("¶ 4 of 23", not announced, so it never talks over the voice)
  and Stop. While it is shown, the article gets more room at the bottom.
  - Previous restarts the current paragraph when past its first sentence,
    otherwise goes to the previous paragraph. It is unavailable on the very
    first sentence; Next is unavailable on the last paragraph. Both use
    `aria-disabled`, not `disabled`, so focus is never swallowed.
  - Stop returns to idle; the next play starts at the first visible
    paragraph. If the bar hides while it has focus, focus returns to the
    reader.
- **← / →** skip to the previous / next paragraph while Listen is playing or
  paused, with the same guards as P (no modifiers, no key repeat, not in a
  field, select or the Aa panel). When idle they do nothing. `[` and `]`
  were rejected: they need AltGr on many layouts.
- **Seeking**: while playing, reading jumps there (after the usual gap);
  while paused, the position, highlight and counter move and the player
  stays paused. Skipping turns following back on and hides "Back to current
  paragraph".
- **Read from here**: a ▶ in the margin (inline-start side, so the right for
  right-to-left articles) of the read block under the mouse, or the block
  tapped. It plays from that block when idle or paused and jumps there when
  playing. Captions, code and tables get none. It is not in the Tab order;
  keyboard users have ← / → and "first visible". Clicking it never takes
  focus away from the reader. In a window too narrow for a margin, a
  smaller ▶ sits in the gap just above the block instead.
- The position is kept only while the reader is open: nothing about the page
  is stored.
- Changing speed or voice while playing restarts the current sentence.
- If something outside MINT stops the speech (the page, another tab), the
  player shows as paused.
- Closing the reader, or leaving the page, stops the speech.

## Highlight and follow-along

- The paragraph being read gets a background tint. Text and links on the tint
  meet the same contrast as on the page (7:1 and 4.5:1, checked by
  `check_contrast.py`).
- While highlighting is on, the reader scrolls to keep the paragraph being
  read on screen.
- If the user scrolls by hand (wheel, touch, keys, scrollbar), following
  stops and a "Back to current paragraph" button appears. Clicking it scrolls
  back and resumes following.
- With highlighting off, there is no tint and no automatic scrolling.

## Help for better voices

- Under the voice picker, "Want a more natural voice?" shows steps:
  - macOS: System Settings → Accessibility → Read & Speak → System voice →
    Manage Voices…, download a voice marked "(Premium)" or "(Enhanced)".
  - Windows: Settings → Time & language → Speech → Manage voices → Add voices.
  - Then restart the browser so it sees the new voice.
- One-time tip on macOS: the first time the user presses play and only basic
  voices exist for the language, a short notice suggests better voices.
- README and store listing get a short section.

## What is read

The title, then the article's text blocks: headings, paragraphs, list items,
quotes, definition lists. Skipped: image captions, code blocks, tables and
footnote reference marks. A paragraph inside a list item or quote is read
once. Long blocks are split into sentences (`Intl.Segmenter`); very long
sentences are split again at commas or spaces.

## Implementation notes

- New module `src/reader/speech.js` (`NS.speech`), injected after
  `styles.js`, before `reader.js`. Listed in `READER_FILES`, both test
  fixtures and `test/unit/helpers.mjs`.
- Pause is implemented as `cancel()` plus the index of the current sentence,
  not `speechSynthesis.pause()`, which is unreliable in Chrome. Every start
  gets a new generation number so that events from cancelled utterances are
  ignored.
- After a `cancel()`, the next `speak()` waits 60 ms, also when a second
  start comes inside those 60 ms (quick skips) and there is nothing left to
  cancel. Speaking in the same
  tick sometimes never started in Chromium on macOS (1 run in 3 when
  changing speed mid-sentence); with the gap, 6 runs in 6 worked.
- The module tolerates a missing `speechSynthesis`, a missing `chrome.i18n`
  and an empty voice list (headless browsers).
- Settings: `listenRate`, `listenHighlight`, `listenVoices` (language →
  voice id; own keys only, language-code pattern, capped count and length),
  `listenTipSeen`.

## Not in this version

- A bundled AI voice (for example Kokoro) for more natural speech.
- Switching voices inside a mixed-language article.
- Word-by-word highlighting.
- A browser-level play/pause shortcut that works outside the reader.

## Verified

- `chrome.i18n.detectLanguage` works from the injected reader script in the
  real extension (e2e test).
- In headless Chromium on macOS (muted): voices load, a local voice is
  chosen, play/pause/resume, speed and voice change mid-sentence, and closing
  the reader stops the speech.

## To verify by hand

- On macOS with a Premium voice installed: Chrome lists it with "(Premium)"
  in its name, and MINT picks it by default. Not yet tested: no Premium or
  Enhanced voice was installed on the development Mac.
- Listening for real in Chrome (not Chromium) on macOS and Windows,
  including follow-along while scrolling and the "Back to current paragraph"
  button.
- Paragraph navigation in real Chrome: quick → presses give one voice and
  the highlight follows; ← mid-paragraph restarts it; "Read from here" in a
  window under 560 px wide sits above the paragraph without covering text.
