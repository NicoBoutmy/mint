// Loads a page into jsdom (a browser simulated inside Node) and injects the
// reader scripts in the same order background.js does, with test/shim.js
// standing in for chrome.storage. Nothing is fetched: page scripts are
// stripped and jsdom does not load images or stylesheets by default.
import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const ROOT = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");

// Same order as READER_FILES in src/background.js, after the test shim.
const SCRIPTS = [
  "test/shim.js",
  "vendor/Readability.js",
  "src/reader/settings.js",
  "src/reader/sanitize.js",
  "src/reader/styles.js",
  "src/reader/speech.js",
  "src/reader/reader.js",
];

export function loadPage(html) {
  const withoutScripts = html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  // jsdom has no layout engine, so window.scrollTo() is "not implemented".
  // Forward everything else so real errors still show up in the test log.
  const virtualConsole = new VirtualConsole();
  virtualConsole.forwardTo(console, { jsdomErrors: "none" });
  virtualConsole.on("jsdomError", (e) => {
    if (!/Not implemented/.test(e.message)) console.error(e);
  });
  const dom = new JSDOM(withoutScripts, {
    virtualConsole,
    url: "http://localhost/test/page.html", // localStorage needs an origin
    runScripts: "outside-only", // page scripts never run; we eval ours
    pretendToBeVisual: true, // provides requestAnimationFrame
  });
  for (const file of SCRIPTS) dom.window.eval(read(file));
  return dom.window;
}

export function loadFixture(name) {
  return loadPage(read(`test/${name}`));
}

// Opens the reader and returns its (test-only, forced-open) shadow root.
export async function openReader(window) {
  await window.__mint.toggle();
  const host = window.document.querySelector("[data-mint]");
  return host && host.shadowRoot;
}

// A stand-in for the browser's speech engine (jsdom has none). Utterances
// are queued, never heard; finish() ends the current one, as the engine
// would. cancel() reports "interrupted", like Chrome. Lives here rather than
// in test/shim.js, which also runs in real browsers.
export const VOICES = [
  { name: "Samantha", lang: "en-US", localService: true, default: true, voiceURI: "Samantha" },
  { name: "Daniel", lang: "en-GB", localService: true, default: false, voiceURI: "Daniel" },
  { name: "Zarvox", lang: "en-US", localService: true, default: false, voiceURI: "Zarvox" },
  { name: "Google US English", lang: "en-US", localService: false, default: false, voiceURI: "Google US English" },
  { name: "Thomas", lang: "fr-FR", localService: true, default: false, voiceURI: "Thomas" },
];

export function installFakeSpeech(window, voices = VOICES) {
  const spoken = [];
  let queue = [];
  const synth = new window.EventTarget();
  Object.assign(synth, {
    speaking: false,
    pending: false,
    getVoices: () => voices,
    speak(u) {
      spoken.push(u);
      queue.push(u);
      synth.speaking = true;
    },
    cancel() {
      const q = queue;
      queue = [];
      synth.speaking = false;
      for (const u of q) if (u.onerror) u.onerror({ error: "interrupted" });
    },
    finish() {
      const u = queue.shift();
      synth.speaking = queue.length > 0;
      if (u && u.onend) u.onend({});
    },
  });
  window.speechSynthesis = synth;
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      Object.assign(this, { text, voice: null, lang: "", rate: 1, onend: null, onerror: null });
    }
  };
  return { synth, spoken };
}

// Lets pending promises and zero-delay timers run.
export const settle = (window) => new Promise((r) => window.setTimeout(r, 0));
