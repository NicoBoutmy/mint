// MINT: styles for the reader view, injected into its shadow root.
// Kept as a string so no extension file has to be exposed to web pages
// (no web_accessible_resources). Contrast of each theme is checked by
// tools/check_contrast.py.
(() => {
  const NS = (globalThis.__mintNS = globalThis.__mintNS || {});

  NS.styles = String.raw`
:host { all: initial; }

/* ---------- Themes ---------- */
.cr-root {
  --bg: #ffffff; --surface: #ffffff; --text: #1d1d1f; --muted: #5c5c61;
  --link: #0b57d0; --accent: #0b57d0; --border: rgba(0,0,0,.12);
  --control: rgba(0,0,0,.05); --control-hover: rgba(0,0,0,.09);
  --shadow: 0 8px 28px rgba(0,0,0,.16), 0 1px 3px rgba(0,0,0,.12);
  --code-bg: rgba(0,0,0,.05); --seg-on: #ffffff; --hl: #fcefb4;
}
.cr-root[data-theme="sepia"] {
  --bg: #f8f1e3; --surface: #fbf6ec; --text: #3b2f23; --muted: #6b5843;
  --link: #8a4a0b; --accent: #8a4a0b; --border: rgba(59,47,35,.16);
  --control: rgba(59,47,35,.06); --control-hover: rgba(59,47,35,.11);
  --code-bg: rgba(59,47,35,.07); --seg-on: #fffdf8; --hl: #efdba4;
}
.cr-root[data-theme="gray"] {
  --bg: #4a4a4d; --surface: #505054; --text: #f2f2f2; --muted: #d0d0d4;
  --link: #b9d4ff; --accent: #b9d4ff; --border: rgba(255,255,255,.16);
  --control: rgba(255,255,255,.08); --control-hover: rgba(255,255,255,.14);
  --shadow: 0 8px 28px rgba(0,0,0,.35), 0 1px 3px rgba(0,0,0,.3);
  --code-bg: rgba(255,255,255,.08); --seg-on: rgba(255,255,255,.24); --hl: #3f3c2e;
}
.cr-root[data-theme="dark"] {
  --bg: #161618; --surface: #232326; --text: #dcdcde; --muted: #a3a3a9;
  --link: #8ab4f8; --accent: #8ab4f8; --border: rgba(255,255,255,.12);
  --control: rgba(255,255,255,.07); --control-hover: rgba(255,255,255,.12);
  --shadow: 0 8px 28px rgba(0,0,0,.5), 0 1px 3px rgba(0,0,0,.4);
  --code-bg: rgba(255,255,255,.07); --seg-on: rgba(255,255,255,.2); --hl: #33301c;
}

/* ---------- Frame ---------- */
.cr-root {
  position: fixed; inset: 0;
  overflow-y: auto; overflow-x: hidden;
  background: var(--bg); color: var(--text);
  color-scheme: light;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  outline: none;
}
.cr-root[data-theme="gray"], .cr-root[data-theme="dark"] { color-scheme: dark; }
.cr-root *, .cr-root *::before, .cr-root *::after { box-sizing: border-box; }

.cr-progress {
  position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 3;
  background: var(--accent);
  transform-origin: 0 50%; transform: scaleX(0);
  pointer-events: none;
}

/* ---------- Top-right controls ---------- */
.cr-toolbar {
  position: fixed; top: 14px; right: 18px; z-index: 4;
  display: flex; gap: 8px;
}
.cr-btn {
  appearance: none; border: 1px solid var(--border); margin: 0;
  background: var(--surface); color: var(--text);
  font: 500 15px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  border-radius: 8px; cursor: pointer;
}
.cr-btn:hover { background: color-mix(in srgb, var(--surface), var(--text) 8%); }
.cr-icon-btn {
  width: 34px; height: 34px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
}
.cr-aa { font-size: 15px; letter-spacing: -.02em; }
.cr-aa .cr-aa-small { font-size: 11px; }
.cr-aa[aria-expanded="true"] { background: var(--control-hover); }

:focus { outline: none; }
:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* ---------- Popover ---------- */
.cr-popover {
  position: fixed; top: 56px; right: 18px; z-index: 5;
  width: 264px; max-height: calc(100vh - 72px); overflow-y: auto;
  padding: 10px;
  background: var(--surface); color: var(--text);
  border: 1px solid var(--border); border-radius: 12px;
  box-shadow: var(--shadow);
  font: 14px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.cr-popover[hidden] { display: none; }
.cr-section + .cr-section { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }

.cr-size-row { display: flex; gap: 6px; }
.cr-size-row .cr-ctl {
  flex: 1; height: 38px;
  font-family: Georgia, "Times New Roman", serif;
}
.cr-size-dec { font-size: 14px; }
.cr-size-inc { font-size: 22px; }

.cr-ctl {
  appearance: none; margin: 0; border: 0; cursor: pointer;
  background: var(--control); color: var(--text);
  border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center;
}
.cr-ctl:hover:not(:disabled) { background: var(--control-hover); }
.cr-ctl:disabled { opacity: .4; cursor: default; }

.cr-themes { display: flex; justify-content: space-between; padding: 2px 8px; }
.cr-swatch {
  appearance: none; margin: 0; cursor: pointer;
  width: 36px; height: 36px; border-radius: 50%;
  border: 1px solid rgba(128,128,128,.55);
  position: relative;
}
.cr-swatch[aria-checked="true"] { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
.cr-swatch[data-value="light"] { background: #ffffff; }
.cr-swatch[data-value="sepia"] { background: #f8f1e3; }
.cr-swatch[data-value="gray"]  { background: #4a4a4d; }
.cr-swatch[data-value="dark"]  { background: #161618; }
.cr-swatch:focus-visible { outline-offset: 5px; }

.cr-fonts { display: flex; flex-direction: column; gap: 2px; }
.cr-font {
  appearance: none; margin: 0; border: 0; cursor: pointer;
  background: transparent; color: var(--text);
  display: flex; align-items: center; justify-content: space-between;
  height: 34px; padding: 0 10px; border-radius: 8px;
  font-size: 16px; text-align: left;
}
.cr-font:hover { background: var(--control); }
.cr-font .cr-check { visibility: hidden; color: var(--accent); }
.cr-font[aria-checked="true"] .cr-check { visibility: visible; }
.cr-font:focus-visible { outline-offset: -2px; }

.cr-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cr-row + .cr-row { margin-top: 8px; }
.cr-row-label { color: var(--muted); font-size: 13px; }
.cr-seg { display: inline-flex; gap: 2px; padding: 2px; background: var(--control); border-radius: 8px; }
.cr-seg .cr-ctl { width: 44px; height: 28px; background: transparent; border-radius: 6px; color: var(--muted); }
.cr-seg .cr-ctl:hover { background: var(--control-hover); }
.cr-seg .cr-ctl[aria-checked="true"] { background: var(--seg-on); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,.18); }
.cr-seg svg { display: block; }

/* ---------- Listen ---------- */
.cr-listen .cr-ic-pause, .cr-player-play .cr-ic-pause { display: none; }
.cr-listen[data-playing="true"] .cr-ic-play, .cr-player-play[data-playing="true"] .cr-ic-play { display: none; }
.cr-listen[data-playing="true"] .cr-ic-pause, .cr-player-play[data-playing="true"] .cr-ic-pause { display: block; }
.cr-listen[data-playing="true"] { background: var(--control-hover); }

.cr-section-title {
  color: var(--muted); font-size: 12px; font-weight: 600;
  letter-spacing: .04em; text-transform: uppercase; margin: 2px 2px 8px;
}
.cr-field { display: flex; flex-direction: column; gap: 6px; }
.cr-field + .cr-field { margin-top: 10px; }
.cr-field .cr-row-label { padding: 0 2px; }
.cr-rates { display: flex; width: 100%; }
.cr-seg.cr-rates .cr-ctl { flex: 1; width: auto; font-size: 12px; font-variant-numeric: tabular-nums; }
.cr-select {
  width: 100%; height: 32px; margin: 0; padding: 0 8px;
  border: 1px solid var(--border); border-radius: 8px;
  background: var(--control); color: var(--text);
  font: 14px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.cr-select:disabled { color: var(--muted); opacity: 1; }
.cr-switch-row {
  appearance: none; border: 0; margin: 10px 0 0; width: 100%;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 2px; border-radius: 8px;
  background: transparent; color: var(--text);
  font: inherit; text-align: left; cursor: pointer;
}
.cr-switch {
  flex: none; position: relative; width: 34px; height: 20px; border-radius: 10px;
  background: var(--control-hover); border: 1px solid var(--border);
}
.cr-switch::after {
  content: ""; position: absolute; top: 2px; left: 2px;
  width: 14px; height: 14px; border-radius: 50%; background: var(--muted);
}
.cr-switch-row[aria-checked="true"] .cr-switch { background: var(--accent); border-color: var(--accent); }
.cr-switch-row[aria-checked="true"] .cr-switch::after { left: 16px; background: var(--surface); }
.cr-link-btn {
  appearance: none; border: 0; margin: 4px 0 0; padding: 4px 2px;
  background: none; color: var(--link); cursor: pointer;
  font: 13px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  text-decoration: underline; text-underline-offset: .15em;
}
.cr-help {
  margin-top: 6px; padding: 10px 12px; border-radius: 8px;
  background: var(--control); font-size: 13px; line-height: 1.45;
}
.cr-help[hidden] { display: none; }
.cr-help ol { margin: 0 0 8px; padding-left: 1.2em; }
.cr-help li + li { margin-top: 4px; }
.cr-help p { margin: 0; color: var(--muted); }

/* The paragraph being read. The shadow gives the tint some room without
   moving the text. */
.cr-root[data-highlight="on"] .cr-reading {
  background: var(--hl); border-radius: 3px;
  box-shadow: 0 0 0 .3em var(--hl);
}

.cr-dock {
  position: fixed; left: 50%; bottom: 20px; z-index: 4;
  transform: translateX(-50%);
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  width: max-content; max-width: calc(100vw - 32px);
  pointer-events: none;
}
.cr-dock > * { pointer-events: auto; }
.cr-notice {
  display: flex; align-items: center; gap: 10px;
  max-width: 460px; padding: 8px 8px 8px 14px;
  background: var(--surface); color: var(--text);
  border: 1px solid var(--border); border-radius: 10px; box-shadow: var(--shadow);
  font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.cr-notice[hidden], .cr-back-reading[hidden] { display: none; }
.cr-notice-action {
  appearance: none; border: 0; margin: 0; flex: none; cursor: pointer;
  padding: 6px 10px; border-radius: 6px;
  background: var(--control); color: var(--text);
  font: 600 13px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.cr-notice-action:hover { background: var(--control-hover); }
.cr-notice-close {
  appearance: none; border: 0; margin: 0; flex: none; cursor: pointer;
  width: 26px; height: 26px; border-radius: 6px;
  display: inline-flex; align-items: center; justify-content: center;
  background: none; color: var(--muted);
}
.cr-notice-close:hover { background: var(--control); }
.cr-back-reading { padding: 9px 16px; font-size: 14px; border-radius: 999px; box-shadow: var(--shadow); }

/* Listen's player bar: previous, play/pause, next, position, stop. */
.cr-player {
  display: flex; align-items: center; gap: 2px;
  padding: 4px; border-radius: 999px;
  background: var(--surface); color: var(--text);
  border: 1px solid var(--border); box-shadow: var(--shadow);
}
.cr-player[hidden] { display: none; }
.cr-player .cr-btn { border-color: transparent; background: transparent; border-radius: 999px; }
.cr-player .cr-btn:hover { background: var(--control); }
.cr-player .cr-btn[aria-disabled="true"] { opacity: .4; cursor: default; }
.cr-player .cr-btn[aria-disabled="true"]:hover { background: transparent; }
.cr-player-pos {
  min-width: 6.5em; padding: 0 8px; text-align: center;
  color: var(--muted); font: 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-variant-numeric: tabular-nums; white-space: nowrap;
}
.cr-player .cr-player-stop { color: var(--muted); }
/* Room under the last lines, so the bar never covers them. */
.cr-root[data-player="on"] .cr-article { padding-bottom: 200px; }

/* "Read from here", in the margin of the paragraph under the pointer. */
.cr-from-here {
  position: absolute; z-index: 1;
  width: 28px; height: 28px; padding: 0; margin: 0;
  display: inline-flex; align-items: center; justify-content: center;
  appearance: none; border: 0; border-radius: 50%; cursor: pointer;
  background: var(--control); color: var(--muted);
}
.cr-from-here:hover { background: var(--control-hover); color: var(--accent); }
.cr-from-here[hidden] { display: none; }
.cr-from-here svg { width: 12px; height: 12px; margin-left: 2px; }
.cr-from-here[data-tight] { width: 22px; height: 22px; }
.cr-from-here[data-tight] svg { width: 10px; height: 10px; }

.cr-visually-hidden {
  position: absolute !important; width: 1px; height: 1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap;
}

/* ---------- Article ---------- */
.cr-article {
  position: relative; /* anchors the "Read from here" button */
  --font: Georgia, "Times New Roman", serif;
  --size: 20px; --leading: 1.65; --measure: 68ch;
  max-width: var(--measure);
  margin: 0 auto;
  padding: 80px 24px 120px;
  font-family: var(--font);
  font-size: var(--size);
  line-height: var(--leading);
  overflow-wrap: break-word;
  hyphens: auto;
}
.cr-header { margin-bottom: 2em; }
.cr-title {
  font-size: 1.75em; line-height: 1.2; font-weight: 700;
  margin: 0 0 .5em; letter-spacing: -.01em;
  text-wrap: balance;
}
.cr-meta { color: var(--muted); font-size: .8em; line-height: 1.5; margin: 0; }
.cr-meta + .cr-meta { margin-top: .15em; }

.cr-content > :first-child { margin-top: 0; }
.cr-content p, .cr-content ul, .cr-content ol, .cr-content dl,
.cr-content blockquote, .cr-content pre, .cr-content table, .cr-content figure {
  margin: 0 0 1.1em;
}
.cr-content h1, .cr-content h2, .cr-content h3,
.cr-content h4, .cr-content h5, .cr-content h6 {
  line-height: 1.25; margin: 1.8em 0 .6em; font-weight: 700;
}
.cr-content h1 { font-size: 1.45em; }
.cr-content h2 { font-size: 1.3em; }
.cr-content h3 { font-size: 1.15em; }
.cr-content h4, .cr-content h5, .cr-content h6 { font-size: 1em; }
.cr-content a { color: var(--link); text-decoration-thickness: 1px; text-underline-offset: .15em; }
.cr-content a:hover { text-decoration-thickness: 2px; }
.cr-content ul, .cr-content ol { padding-left: 1.4em; }
.cr-content li + li { margin-top: .3em; }
.cr-content blockquote {
  margin-left: 0; padding-left: 1em;
  border-left: 3px solid var(--border); color: var(--text); font-style: italic;
}
.cr-content img, .cr-content svg, .cr-content picture {
  display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 2px;
}
.cr-content p img { display: inline-block; vertical-align: middle; }
.cr-content figure { margin-left: 0; margin-right: 0; }
.cr-content figcaption, .cr-content caption {
  color: var(--muted); font-size: .8em; line-height: 1.45; margin-top: .6em; text-align: left;
}
.cr-content hr { border: 0; border-top: 1px solid var(--border); margin: 2em 0; }
.cr-content pre, .cr-content code, .cr-content kbd, .cr-content samp {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .85em;
}
.cr-content code { background: var(--code-bg); padding: .1em .3em; border-radius: 4px; }
.cr-content pre {
  background: var(--code-bg); padding: .9em 1em; border-radius: 6px;
  overflow-x: auto; line-height: 1.5; hyphens: none;
}
.cr-content pre code { background: none; padding: 0; font-size: 1em; }
.cr-content table { display: block; overflow-x: auto; border-collapse: collapse; font-size: .9em; }
.cr-content th, .cr-content td { border: 1px solid var(--border); padding: .4em .6em; text-align: left; }
.cr-content sup, .cr-content sub { line-height: 0; }

/* ---------- Not-an-article message ---------- */
.cr-empty {
  min-height: 100vh; display: flex; align-items: center; justify-content: center;
  padding: 24px; text-align: center;
}
.cr-empty-inner { max-width: 26em; font: 17px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.cr-empty h1 { font-size: 22px; margin: 0 0 .4em; }
.cr-empty p { color: var(--muted); margin: 0 0 1.4em; }
.cr-empty .cr-btn { padding: 10px 18px; }

@media (max-width: 560px) {
  .cr-article { padding: 64px 18px 96px; }
  .cr-popover { right: 10px; left: 10px; width: auto; }
}
@media print {
  .cr-dock, .cr-from-here { display: none !important; }
}
@media (prefers-reduced-motion: no-preference) {
  .cr-ctl, .cr-font, .cr-btn { transition: background-color .12s ease; }
  .cr-reading { transition: background-color .2s ease, box-shadow .2s ease; }
}
`;
})();
