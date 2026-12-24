// Test-only stand-in for chrome.storage so the reader scripts can run on a
// plain web page. Not part of the extension (not listed in the manifest).
(() => {
  const KEY = "__mintTestStorage";
  const read = () => JSON.parse(localStorage.getItem(KEY) || "{}");
  window.chrome = window.chrome || {};
  chrome.storage = {
    local: {
      get: async (k) => { const all = read(); return k in all ? { [k]: all[k] } : {}; },
      set: async (obj) => { localStorage.setItem(KEY, JSON.stringify({ ...read(), ...obj })); },
    },
    onChanged: { addListener() {}, removeListener() {} },
  };
  // Test only: force shadow roots open so tests can inspect the reader.
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) { return attach.call(this, { ...init, mode: "open" }); };
  // Simulate the toolbar icon / shortcut.
  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.shiftKey && e.code === "KeyR") { e.preventDefault(); globalThis.__mint.toggle(); }
  });
})();

// Test/screenshot only: ?reader=1 opens the reader on load; theme, font,
// size, width and spacing params preset the settings; popover=1 opens Aa;
// scroll=N scrolls the reader; listen=N presses play with a silent stand-in
// for the speech engine, skips N paragraphs ahead and points at the next one.
window.addEventListener("load", async () => {
  const q = new URLSearchParams(location.search);
  if (!q.has("reader")) return;
  const preset = {};
  for (const k of ["theme", "font", "width", "spacing"]) if (q.has(k)) preset[k] = q.get(k);
  if (q.has("size")) preset.fontSize = Number(q.get("size"));
  if (q.has("listen")) preset.listenTipSeen = true; // the macOS voice tip would cover the text
  // Headless Chrome has no voices: the Aa panel would say none is installed.
  if (q.has("listen") || q.has("popover")) silentSpeech();
  if (Object.keys(preset).length) {
    const cur = (await chrome.storage.local.get("readerSettings")).readerSettings || {};
    await chrome.storage.local.set({ readerSettings: { ...cur, ...preset } });
  }
  await globalThis.__mint.toggle();
  const sr = document.querySelector("[data-mint]").shadowRoot;
  if (q.has("scroll")) sr.querySelector(".cr-root").scrollTop = Number(q.get("scroll"));
  if (q.has("popover")) sr.querySelector(".cr-aa").click();
  if (q.has("listen")) {
    const until = async (ok) => { while (!ok()) await new Promise((r) => setTimeout(r, 20)); };
    sr.querySelector(".cr-listen").click();
    await until(() => sr.querySelector(".cr-reading"));
    for (let i = Number(q.get("listen")); i > 0; i--) sr.querySelector(".cr-next").click();
    const paras = Array.from(sr.querySelectorAll(".cr-content p"));
    const next = paras[paras.indexOf(sr.querySelector(".cr-reading")) + 1];
    if (next) next.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
  }
});

// One local voice that never makes a sound and never finishes a sentence.
function silentSpeech() {
  const synth = new EventTarget();
  const voice = { name: "Samantha", lang: "en-US", localService: true, default: true, voiceURI: "Samantha" };
  Object.assign(synth, {
    speaking: false,
    pending: false,
    getVoices: () => [voice],
    speak() { synth.speaking = true; },
    cancel() { synth.speaking = false; },
  });
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
}
