// Listen inside the reader: the toolbar button, the P shortcut, the panel
// controls, the highlight and follow-along, and stopping on close.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadFixture, openReader, installFakeSpeech, settle } from "./helpers.mjs";

async function reader({ voices } = {}) {
  const window = loadFixture("fixture-article.html");
  const fake = installFakeSpeech(window, voices);
  const shadow = await openReader(window);
  await settle(window); // language and voices load in the background
  const q = (sel) => shadow.querySelector(sel);
  const key = (init) => window.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  return { window, shadow, q, key, ...fake };
}

test("the Listen button reads from the title with a local voice, and pauses", async () => {
  const { window, q, spoken, synth } = await reader();
  const btn = q(".cr-listen");
  assert.equal(btn.getAttribute("aria-label"), "Listen (P)");
  btn.click();
  await settle(window);
  assert.equal(spoken[0].text, "Why the Humble Paperback Changed Reading");
  assert.equal(spoken[0].voice.name, "Samantha");
  assert.equal(btn.getAttribute("aria-label"), "Pause (P)");
  assert.ok(q(".cr-title").classList.contains("cr-reading"));

  synth.finish();
  assert.ok(q(".cr-content p").classList.contains("cr-reading"), "highlight moves to the first paragraph");
  assert.ok(!q(".cr-title").classList.contains("cr-reading"));

  btn.click();
  assert.equal(synth.speaking, false);
  assert.equal(btn.getAttribute("aria-label"), "Listen (P)");
});

test("P plays and pauses; Cmd+P, Ctrl+P and Shift+P are left alone", async () => {
  const { window, q, key, spoken } = await reader();
  for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true, key: "P" }]) key({ key: "p", ...mod });
  await settle(window);
  assert.equal(spoken.length, 0);
  key({ key: "p" });
  await settle(window);
  assert.equal(spoken.length, 1);
  key({ key: "p", repeat: true });
  assert.equal(q(".cr-listen").getAttribute("aria-label"), "Pause (P)", "a held key doesn't toggle again");
  key({ key: "p" });
  assert.equal(q(".cr-listen").getAttribute("aria-label"), "Listen (P)");
});

test("P is ignored while the voice menu has focus", async () => {
  const { window, q, key, spoken } = await reader();
  q(".cr-aa").click();
  q("#cr-voice").focus();
  key({ key: "p" });
  await settle(window);
  assert.equal(spoken.length, 0);
});

test("the voice menu lists local voices for the language only, and remembers a choice", async () => {
  const { window, q, spoken } = await reader();
  const sel = q("#cr-voice");
  assert.deepEqual(Array.from(sel.options, (o) => o.value), ["Samantha", "Daniel"]); // no Zarvox, no Google, no French
  sel.value = "Daniel";
  sel.dispatchEvent(new window.Event("change"));
  q(".cr-listen").click();
  await settle(window);
  assert.equal(spoken[0].voice.name, "Daniel");
  await new Promise((r) => window.setTimeout(r, 200)); // settings saves are debounced
  const stored = JSON.parse(window.localStorage.getItem("__mintTestStorage")).readerSettings;
  assert.deepEqual(JSON.parse(JSON.stringify(stored.listenVoices)), { en: "Daniel" });
});

test("speed buttons change the reading rate", async () => {
  const { window, q, spoken } = await reader();
  q('.cr-rates [data-value="1.5"]').click();
  q(".cr-listen").click();
  await settle(window);
  assert.equal(spoken[0].rate, 1.5);
});

test("without a voice for the article's language, nothing is spoken and MINT says why", async () => {
  const fr = [{ name: "Thomas", lang: "fr-FR", localService: true, default: true, voiceURI: "Thomas" }];
  const { window, q, spoken } = await reader({ voices: fr });
  assert.equal(q("#cr-voice").disabled, true);
  q(".cr-listen").click();
  await settle(window);
  assert.equal(spoken.length, 0);
  assert.equal(q(".cr-notice").hidden, false);
  assert.match(q(".cr-notice").textContent, /No English voice is installed/);
  q(".cr-notice-action").click();
  assert.equal(q(".cr-popover").hidden, false, "How to add one opens the help");
  assert.equal(q("#cr-voice-help").hidden, false);
});

test("highlighting can be switched off", async () => {
  const { window, q } = await reader();
  assert.equal(q(".cr-root").dataset.highlight, "on");
  q(".cr-switch-row").click();
  assert.equal(q(".cr-root").dataset.highlight, "off");
  assert.equal(q(".cr-switch-row").getAttribute("aria-checked"), "false");
  q(".cr-listen").click();
  await settle(window);
  q(".cr-root").dispatchEvent(new window.WheelEvent("wheel"));
  assert.equal(q(".cr-back-reading").hidden, true, "no follow-along without highlighting");
});

test("scrolling by hand stops following; Back to current paragraph resumes it", async () => {
  const { window, q } = await reader();
  q(".cr-listen").click();
  await settle(window);
  assert.equal(q(".cr-back-reading").hidden, true);
  q(".cr-root").dispatchEvent(new window.WheelEvent("wheel"));
  assert.equal(q(".cr-back-reading").hidden, false);
  q(".cr-back-reading").click();
  assert.equal(q(".cr-back-reading").hidden, true);
});

// jsdom has no layout: pretend the reader is scrolled to "What it means now".
function scrollToLastSection(window, q) {
  q(".cr-root").scrollTop = 2000;
  const shown = (el) => el.closest("h2") && el.textContent === "What it means now";
  let past = true;
  for (const el of q(".cr-article").querySelectorAll("h1, h2, p")) {
    if (shown(el)) past = false;
    const top = past ? -400 : 200;
    el.getBoundingClientRect = () => ({ top, bottom: top + 100 });
  }
}

test("play starts at the first paragraph on screen", async () => {
  const { window, q, spoken } = await reader();
  scrollToLastSection(window, q);
  q(".cr-listen").click();
  await settle(window);
  assert.equal(spoken[0].text, "What it means now");
});

test("after the article ends, the next play starts over from the title", async () => {
  const { window, q, synth, spoken } = await reader();
  q(".cr-listen").click();
  await settle(window);
  while (synth.speaking) synth.finish();
  assert.equal(q(".cr-listen").getAttribute("aria-label"), "Listen (P)");
  assert.equal(q(".cr-reading"), null, "no highlight left after the end");
  scrollToLastSection(window, q); // follow-along left the view near the end
  const before = spoken.length;
  q(".cr-listen").click();
  await settle(window);
  assert.equal(spoken[before].text, "Why the Humble Paperback Changed Reading");
});

test("scrolling inside the Aa panel doesn't stop following", async () => {
  const { window, q } = await reader();
  q(".cr-listen").click();
  await settle(window);
  q(".cr-aa").click();
  q(".cr-popover").dispatchEvent(new window.WheelEvent("wheel", { bubbles: true, composed: true }));
  assert.equal(q(".cr-back-reading").hidden, true);
});

test("closing the reader stops the voice", async () => {
  const { window, q, synth } = await reader();
  q(".cr-listen").click();
  await settle(window);
  assert.equal(synth.speaking, true);
  q(".cr-close").click();
  assert.equal(synth.speaking, false);
  assert.equal(window.__mint.isOpen(), false);
});

test("the Listen section's controls stay inside the panel's Tab loop", async () => {
  const { q, shadow } = await reader();
  q(".cr-aa").click();
  const sel = q("#cr-voice");
  sel.focus();
  // Tab from the last control wraps to the first; the select is part of the loop.
  const last = q(".cr-link-btn");
  last.focus();
  last.dispatchEvent(new shadow.host.ownerDocument.defaultView.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  assert.equal(shadow.activeElement, q(".cr-size-dec"));
});

test("pages that aren't articles have no Listen button", async () => {
  const window = loadFixture("fixture-nonarticle.html");
  installFakeSpeech(window);
  const shadow = await openReader(window);
  assert.equal(shadow.querySelector(".cr-listen"), null);
});
