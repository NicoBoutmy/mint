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

// ---------------------------------------------------------------- navigation

const gap = (window) => new Promise((r) => window.setTimeout(r, 100)); // the cancel gap
const reading = (q) => q(".cr-reading");
const paras = (q) => Array.from(q(".cr-content").querySelectorAll("p"));

test("the player bar shows while playing or paused, and Stop hides it and returns focus", async () => {
  const { window, q, shadow, synth, spoken } = await reader();
  const bar = q(".cr-player");
  assert.equal(bar.hidden, true, "hidden before the first play");
  q(".cr-listen").click();
  await settle(window);
  assert.equal(bar.hidden, false);
  assert.equal(q(".cr-player-play").getAttribute("aria-label"), "Pause (P)");
  q(".cr-player-play").click();
  assert.equal(bar.hidden, false, "still there while paused");
  assert.equal(q(".cr-listen").getAttribute("aria-label"), "Listen (P)");

  q(".cr-player-stop").focus();
  q(".cr-player-stop").click();
  assert.equal(bar.hidden, true);
  assert.equal(reading(q), null);
  assert.equal(shadow.activeElement, q(".cr-root"), "focus isn't lost with the bar");
  assert.equal(synth.speaking, false);

  scrollToLastSection(window, q);
  const before = spoken.length;
  q(".cr-listen").click();
  await settle(window);
  await gap(window);
  assert.equal(spoken[before].text, "What it means now", "after Stop, play starts where the reader is");
});

test("the bar hides at the end of the article", async () => {
  const { window, q, synth } = await reader();
  q(".cr-listen").click();
  await settle(window);
  while (synth.speaking) synth.finish();
  assert.equal(q(".cr-player").hidden, true);
});

test("next and previous move the highlight and the counter, with buttons and arrow keys", async () => {
  const { window, q, key, spoken } = await reader();
  q(".cr-listen").click();
  await settle(window);
  assert.ok(q(".cr-title").classList.contains("cr-reading"));
  assert.match(q(".cr-player-pos").textContent, /^¶ 1 of \d+$/);
  assert.equal(q(".cr-prev").getAttribute("aria-disabled"), "true");
  q(".cr-prev").click(); // no-op at the start
  assert.ok(q(".cr-title").classList.contains("cr-reading"));

  q(".cr-next").click();
  const [p1, p2] = paras(q);
  assert.equal(reading(q), p1, "the highlight moves at once");
  assert.match(q(".cr-player-pos").textContent, /^¶ 2 of /);
  assert.equal(q(".cr-prev").getAttribute("aria-disabled"), "false");
  key({ key: "ArrowRight" });
  assert.equal(reading(q), p2);
  await gap(window);
  assert.match(spoken.at(-1).text, /^Cheap editions had existed/);
  key({ key: "ArrowLeft" }); // at the start of p2: previous paragraph
  assert.equal(reading(q), p1);
  key({ key: "ArrowLeft" });
  assert.ok(q(".cr-title").classList.contains("cr-reading"));
});

test("previous in the middle of a paragraph restarts it; pressed again, goes back one", async () => {
  const { window, q, key, synth, spoken } = await reader();
  q(".cr-listen").click();
  await settle(window);
  synth.finish(); // first sentence of the first paragraph
  synth.finish(); // its second sentence
  const [p1] = paras(q);
  assert.equal(reading(q), p1);
  key({ key: "ArrowLeft" });
  await gap(window);
  assert.match(spoken.at(-1).text, /^For most of the history/, "restarts the paragraph");
  assert.equal(reading(q), p1);
  key({ key: "ArrowLeft" });
  assert.ok(q(".cr-title").classList.contains("cr-reading"));
});

test("Previous becomes available once the reading moves past the very first sentence", async () => {
  const { window, q, synth } = await reader();
  q(".cr-listen").click();
  await settle(window);
  assert.equal(q(".cr-prev").getAttribute("aria-disabled"), "true");
  synth.finish();
  assert.equal(q(".cr-prev").getAttribute("aria-disabled"), "false");
});

test("Next is unavailable on the last paragraph", async () => {
  const { window, q, synth } = await reader();
  q(".cr-listen").click();
  await settle(window);
  let guard = 500;
  while (q(".cr-next").getAttribute("aria-disabled") !== "true" && guard--) synth.finish();
  const [n, of] = q(".cr-player-pos").textContent.match(/\d+/g);
  assert.equal(n, of, "on the last paragraph");
  const last = reading(q);
  q(".cr-next").click();
  assert.equal(reading(q), last);
});

test("arrow keys do nothing when idle, with modifiers, or with focus in the Aa panel", async () => {
  const { window, q, key, spoken } = await reader();
  key({ key: "ArrowRight" });
  await settle(window);
  assert.equal(spoken.length, 0, "idle: arrows are left alone");
  q(".cr-listen").click();
  await settle(window);
  key({ key: "ArrowRight", shiftKey: true });
  key({ key: "ArrowRight", altKey: true });
  key({ key: "ArrowRight", repeat: true });
  assert.ok(q(".cr-title").classList.contains("cr-reading"));
  q(".cr-aa").click();
  q("#cr-voice").focus();
  key({ key: "ArrowRight" });
  q('.cr-rates [data-value="1"]').focus();
  key({ key: "ArrowRight" });
  assert.ok(q(".cr-title").classList.contains("cr-reading"));
});

test("skipping after scrolling by hand follows the voice again", async () => {
  const { window, q } = await reader();
  q(".cr-listen").click();
  await settle(window);
  q(".cr-root").dispatchEvent(new window.WheelEvent("wheel"));
  assert.equal(q(".cr-back-reading").hidden, false);
  q(".cr-next").click();
  assert.equal(q(".cr-back-reading").hidden, true);
});

// ---------------------------------------------------------------- read from here

const hover = (window, node) =>
  node.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true, composed: true }));

test("hovering a paragraph shows Read from here; clicking it starts there", async () => {
  const { window, q, spoken } = await reader();
  const btn = q(".cr-from-here");
  assert.equal(btn.hidden, true);
  const p2 = paras(q)[1];
  hover(window, p2);
  assert.equal(btn.hidden, false);
  assert.equal(btn.getAttribute("aria-label"), "Read from here");
  btn.click();
  await settle(window);
  assert.match(spoken[0].text, /^Cheap editions had existed/);
  assert.equal(reading(q), p2);
  assert.equal(q(".cr-player").hidden, false);
});

test("Read from here jumps while playing, and plays from there while paused", async () => {
  const { window, q, spoken } = await reader();
  q(".cr-listen").click();
  await settle(window);
  const ps = paras(q);
  hover(window, ps[3]);
  q(".cr-from-here").click();
  assert.equal(reading(q), ps[3]);
  await gap(window);
  assert.equal(spoken.at(-1).text.slice(0, 20), ps[3].textContent.slice(0, 20));

  q(".cr-player-play").click(); // pause
  hover(window, ps[0]);
  q(".cr-from-here").click();
  await gap(window);
  assert.equal(q(".cr-listen").getAttribute("aria-label"), "Pause (P)", "playing again");
  assert.match(spoken.at(-1).text, /^For most of the history/);
});

test("Read from here isn't offered on captions; inside a list item it targets the paragraph", async () => {
  const window = loadFixture("fixture-article.html");
  // A list item whose text sits in a child paragraph.
  const extra = window.document.createElement("ul");
  extra.innerHTML = "<li><p>A list item paragraph that MINT reads once.</p></li>";
  window.document.querySelector("blockquote").after(extra);
  installFakeSpeech(window);
  const shadow = await openReader(window);
  await settle(window);
  const q = (sel) => shadow.querySelector(sel);
  const btn = q(".cr-from-here");
  const cap = q("figcaption");
  if (cap) {
    hover(window, cap);
    assert.equal(btn.hidden, true, "captions aren't read, so no button");
  }
  const li = Array.from(q(".cr-content").querySelectorAll("li")).find((x) => /list item paragraph/.test(x.textContent));
  assert.ok(li, "the list item survived extraction");
  const p = li.querySelector("p");
  let placedOn = null;
  p.getBoundingClientRect = () => { placedOn = "p"; return { top: 0, bottom: 20, left: 100, right: 500 }; };
  li.getBoundingClientRect = () => { placedOn = "li"; return { top: 0, bottom: 20, left: 80, right: 500 }; };
  hover(window, p);
  assert.equal(btn.hidden, false);
  assert.equal(placedOn, "p");
});

test("in a right-to-left article, Read from here sits on the right", async () => {
  const { window, q } = await reader();
  q(".cr-article").setAttribute("dir", "rtl");
  hover(window, paras(q)[0]);
  assert.equal(q(".cr-from-here").dataset.side, "right");
  q(".cr-article").removeAttribute("dir");
  hover(window, paras(q)[1]);
  assert.equal(q(".cr-from-here").dataset.side, "left");
});

test("closing the reader takes the player bar and Read from here with it", async () => {
  const { window, q, shadow } = await reader();
  q(".cr-listen").click();
  await settle(window);
  q(".cr-close").click();
  assert.equal(window.document.querySelector("[data-mint]"), null);
  assert.equal(shadow.host.isConnected, false);
});

test("in a narrow window, Read from here moves above the paragraph instead of covering it", async () => {
  const { window, q } = await reader();
  const p = paras(q)[1];
  p.getBoundingClientRect = () => ({ top: 300, bottom: 400, left: 18, right: 380 });
  q(".cr-article").getBoundingClientRect = () => ({ top: 0, bottom: 2000, left: 0, right: 400 });
  hover(window, p);
  const btn = q(".cr-from-here");
  assert.equal(btn.hidden, false);
  assert.ok("tight" in btn.dataset);
  assert.equal(btn.style.left, "18px");
  assert.equal(btn.style.top, "278px");
});

test("clicking Read from here leaves focus on the reader", async () => {
  const { window, q, shadow } = await reader();
  hover(window, paras(q)[1]);
  const btn = q(".cr-from-here");
  btn.focus(); // what a real mouse click would do
  btn.click();
  assert.equal(btn.hidden, true);
  assert.equal(shadow.activeElement, q(".cr-root"));
});
