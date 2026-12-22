// Listen (src/reader/speech.js): what is read, in which language, with
// which voice, and the player. The most important rule: MINT never speaks
// with a voice that isn't installed on the computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage, installFakeSpeech, VOICES } from "./helpers.mjs";

function setup(body = "") {
  const window = loadPage(`<!doctype html><body>${body}</body>`);
  return { window, SP: window.__mintNS.speech };
}

// jsdom arrays come from another realm, so compare as plain JSON.
const deepEqual = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);

const voice = (name, lang, extra = {}) =>
  ({ name, lang, localService: true, default: false, voiceURI: name, ...extra });

test("reads leaf text blocks once each, skipping captions, code, tables and footnote marks", () => {
  const { window, SP } = setup(`<div id="a">
    <h1>Title</h1><p class="cr-meta">By Someone</p>
    <p>Para one<sup><a href="#f">1</a></sup>.</p>
    <ul><li><p>Item para</p></li><li>Plain item</li></ul>
    <blockquote><p>Quote</p></blockquote>
    <figure><img alt=""><figcaption>Caption</figcaption></figure>
    <pre>let code = 1;</pre>
    <table><tr><td><p>Cell</p></td></tr></table>
    <p>Line<br>break and E=mc<sup>2</sup></p>
  </div>`);
  const texts = SP.collectBlocks(window.document.getElementById("a")).map((b) => b.text);
  deepEqual(texts, ["Title", "Para one.", "Item para", "Plain item", "Quote", "Line break and E=mc2"]);
});

test("text is split into sentences, and very long sentences are split again", () => {
  const { SP } = setup();
  deepEqual(Array.from(SP.chunk("First one. Second one? Third!", "en")), ["First one.", "Second one?", "Third!"]);
  const long = Array.from({ length: 80 }, (_, i) => `clause ${i}`).join(", ") + ".";
  const parts = SP.chunk(long, "en");
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 280));
  assert.equal(parts.join(" "), long);
});

test("never picks a voice that isn't installed on the computer", () => {
  const { SP } = setup();
  const online = { ...voice("Google US English (Premium)", "en-US"), localService: false };
  assert.equal(SP.pickVoice([online], "en", {}), null);
  assert.equal(SP.pickVoice([online, voice("Samantha", "en-US")], "en", {}).name, "Samantha");
  // Even when the user once chose it.
  assert.equal(SP.pickVoice([online], "en", { en: online.voiceURI }), null);
});

test("prefers Premium, then Enhanced, then standard, then older voices", () => {
  const { SP } = setup();
  const list = [voice("Fred", "en-US"), voice("Samantha", "en-US", { default: true }),
    voice("Evan (Enhanced)", "en-US"), voice("Ava (Premium)", "en-US"), voice("Eddy (English (United States))", "en-US")];
  deepEqual(SP.voicesFor(list, "en").map((v) => v.name),
    ["Ava (Premium)", "Evan (Enhanced)", "Samantha", "Eddy (English (United States))", "Fred"]);
});

test("matches the language, prefers the region, and hides novelty voices", () => {
  const { SP } = setup();
  // The user's region first, then the page's, then the system default.
  deepEqual(SP.voicesFor(VOICES, "en-GB").map((v) => v.name), ["Daniel", "Samantha"]);
  deepEqual(SP.voicesFor(VOICES, "en-GB", "US").map((v) => v.name), ["Samantha", "Daniel"]);
  deepEqual(SP.voicesFor(VOICES, "en").map((v) => v.name), ["Samantha", "Daniel"]);
  assert.equal(SP.voicesFor([voice("Daniel", "en-GB"), voice("Moira", "en-IE")], "en-GB")[0].name, "Daniel");
  assert.equal(SP.voicesFor([voice("Moira", "en-IE"), voice("Daniel", "en-GB")], "en", "GB")[0].name, "Daniel");
  deepEqual(SP.voicesFor(VOICES, "fr").map((v) => v.name), ["Thomas"]);
  assert.equal(SP.pickVoice(VOICES, "ja", {}), null);
  assert.equal(SP.pickVoice([voice("Nora", "nb-NO")], "no", {}).name, "Nora"); // alias
});

test("a remembered voice wins while it is still installed", () => {
  const { SP } = setup();
  assert.equal(SP.pickVoice(VOICES, "en", { en: "Daniel" }).name, "Daniel");
  assert.equal(SP.pickVoice(VOICES, "en", { en: "Removed voice" }).name, "Samantha");
  assert.equal(SP.pickVoice(VOICES, "fr", { en: "Daniel" }).name, "Thomas");
});

test("language: confident detection first, then the page's language, then the browser's", async () => {
  const { window, SP } = setup();
  // No detector available (a plain web page).
  assert.equal(await SP.detectLanguage("Bonjour à tous", "en", "de-DE"), "en");
  assert.equal(await SP.detectLanguage("Bonjour à tous", "", "de-DE"), "de-DE");

  let reply = { isReliable: true, languages: [{ language: "fr", percentage: 97 }] };
  window.chrome.i18n = { detectLanguage: (_text, cb) => cb(reply) };
  assert.equal(await SP.detectLanguage("Bonjour à tous", "en", "en-US"), "fr"); // page says en, text is French
  assert.equal(await SP.detectLanguage("Bonjour à tous", "fr-CA", "en-US"), "fr-CA"); // keeps the region
  reply = { isReliable: false, languages: [{ language: "fr", percentage: 40 }] };
  assert.equal(await SP.detectLanguage("Bonjour", "en", "en-US"), "en");
});

test("speakLocal refuses any voice that isn't local, before anything is spoken", () => {
  const { window, SP } = setup();
  const { spoken } = installFakeSpeech(window);
  assert.throws(() => SP.speakLocal("Hello", null, 1), /installed on this computer/);
  assert.throws(() => SP.speakLocal("Hello", VOICES[3], 1), /installed on this computer/);
  assert.equal(spoken.length, 0);
  const u = SP.speakLocal("Hello", VOICES[0], 1.5);
  assert.equal(u.voice, VOICES[0]);
  assert.equal(u.rate, 1.5);
  assert.equal(spoken.length, 1);
});

const wait = (window, ms) => new Promise((r) => window.setTimeout(r, ms));

function player(window, SP, n = 3) {
  const fake = installFakeSpeech(window);
  const log = [];
  const items = Array.from({ length: n }, (_, i) => ({ block: i, text: `Sentence ${i}.` }));
  const p = SP.createPlayer({ items, onItem: (i) => log.push(`item ${i}`), onState: (s) => log.push(s) });
  p.setVoice(VOICES[0]);
  return { ...fake, p, log };
}

test("the player reads items in order and starts over after the end", () => {
  const { window, SP } = setup();
  const { synth, spoken, p, log } = player(window, SP, 2);
  p.play(0);
  synth.finish();
  synth.finish();
  deepEqual(spoken.map((u) => u.text), ["Sentence 0.", "Sentence 1."]);
  deepEqual(log, ["playing", "item 0", "item 1", "ended"]);
  assert.equal(p.playing, false);
  assert.equal(p.index, 0);
});

test("pause, then play, repeats the sentence that was cut off; stale events are ignored", async () => {
  const { window, SP } = setup();
  const { synth, spoken, p, log } = player(window, SP);
  p.play(0);
  synth.finish();
  const cutOff = spoken[1];
  p.pause();
  assert.equal(synth.speaking, false);
  p.play();
  await wait(window, 100); // the gap after a cancel applies here too
  assert.equal(spoken[2].text, "Sentence 1.");
  cutOff.onend({}); // a late event from the cancelled utterance
  assert.equal(spoken.length, 3, "nothing extra was spoken");
  deepEqual(log, ["playing", "item 0", "item 1", "paused", "playing", "item 1"]);
});

test("changing speed or voice while playing restarts the current sentence, after a short gap", async () => {
  const { window, SP } = setup();
  const { spoken, p } = player(window, SP);
  p.play(1);
  p.setRate(1.5);
  assert.equal(spoken.length, 1, "not in the same tick as the cancel");
  await wait(window, 100);
  assert.equal(spoken.at(-1).text, "Sentence 1.");
  assert.equal(spoken.at(-1).rate, 1.5);
  p.setVoice(VOICES[1]);
  await wait(window, 100);
  assert.equal(spoken.at(-1).voice.name, "Daniel");
  assert.equal(spoken.length, 3);
});

test("a restart that is overtaken by a pause never speaks", async () => {
  const { window, SP } = setup();
  const { spoken, p } = player(window, SP);
  p.play(0);
  p.setRate(2);
  p.pause();
  await wait(window, 100);
  assert.equal(spoken.length, 1);
  assert.equal(p.playing, false);
});

test("an engine error stops the player; an interruption from outside pauses it", async () => {
  const { window, SP } = setup();
  const { spoken, p, log } = player(window, SP);
  p.play(0);
  spoken[0].onerror({ error: "synthesis-failed" });
  assert.equal(p.playing, false);
  assert.equal(log.at(-1), "error");
  p.play(1);
  await wait(window, 100);
  spoken[1].onerror({ error: "interrupted" }); // the page called speechSynthesis.cancel()
  assert.equal(p.playing, false);
  assert.equal(log.at(-1), "paused");
  p.play();
  await wait(window, 100);
  assert.equal(spoken.at(-1).text, "Sentence 1.", "resumes the interrupted sentence");
});

test("a refreshed voice list with the same voice doesn't restart the sentence", () => {
  const { window, SP } = setup();
  const { spoken, p } = player(window, SP);
  p.play(0);
  p.setVoice({ ...VOICES[0] }); // new object, same voiceURI
  assert.equal(spoken.length, 1);
});

test("the player refuses to start without a local voice", () => {
  const { window, SP } = setup();
  const { spoken, p, log } = player(window, SP);
  p.setVoice(VOICES[3]); // online
  p.play(0);
  assert.equal(spoken.length, 0);
  assert.equal(log.at(-1), "error");
});

// Items for three blocks: 0 has two sentences, 1 has three, 2 has one.
const PARAS = [0, 0, 1, 1, 1, 2].map((block, i) => ({ block, text: `Sentence ${i}.` }));

test("paragraph helpers: previous restarts the paragraph first, next stops at the last one", () => {
  const { SP } = setup();
  assert.equal(SP.blockStart(PARAS, 4), 2);
  assert.equal(SP.blockStart(PARAS, 2), 2);
  assert.equal(SP.blockStart(PARAS, 0), 0);
  assert.equal(SP.previousParagraph(PARAS, 4), 2, "mid-paragraph: back to its start");
  assert.equal(SP.previousParagraph(PARAS, 2), 0, "at its start: the previous paragraph");
  assert.equal(SP.previousParagraph(PARAS, 1), 0);
  assert.equal(SP.previousParagraph(PARAS, 0), 0);
  assert.equal(SP.nextParagraph(PARAS, 0), 2);
  assert.equal(SP.nextParagraph(PARAS, 3), 5);
  assert.equal(SP.nextParagraph(PARAS, 5), -1, "no paragraph after the last one");
});

function paraPlayer(window, SP) {
  const fake = installFakeSpeech(window);
  const log = [];
  const p = SP.createPlayer({ items: PARAS, onItem: (i) => log.push(`item ${i}`), onState: (s) => log.push(s) });
  p.setVoice(VOICES[0]);
  return { ...fake, p, log };
}

test("seek while playing cancels, then speaks the target with a local voice after the gap", async () => {
  const { window, SP } = setup();
  const { synth, spoken, p, log } = paraPlayer(window, SP);
  p.play(0);
  const old = spoken[0];
  p.seek(2);
  assert.equal(p.index, 2);
  assert.equal(log.at(-1), "item 2", "the UI hears about it at once");
  assert.equal(spoken.length, 1, "not in the same tick as the cancel");
  await wait(window, 100);
  assert.equal(spoken.at(-1).text, "Sentence 2.");
  assert.equal(spoken.at(-1).voice.localService, true);
  old.onend({}); // late event from the cancelled utterance
  assert.equal(spoken.length, 2);
  synth.finish();
  assert.equal(spoken.at(-1).text, "Sentence 3.");
});

test("seek while paused moves without speaking; play then reads from there", async () => {
  const { window, SP } = setup();
  const { spoken, p, log } = paraPlayer(window, SP);
  p.play(0);
  p.pause();
  p.seek(5);
  assert.equal(spoken.length, 1);
  assert.equal(p.playing, false);
  assert.equal(p.index, 5);
  assert.equal(log.at(-1), "item 5");
  p.play();
  await wait(window, 100);
  assert.equal(spoken.at(-1).text, "Sentence 5.");
});

test("several quick seeks speak only the last target", async () => {
  const { window, SP } = setup();
  const { spoken, p } = paraPlayer(window, SP);
  p.play(0);
  p.seek(2);
  p.seek(5);
  p.seek(3);
  await wait(window, 100);
  assert.deepEqual(spoken.map((u) => u.text), ["Sentence 0.", "Sentence 3."]);
});

test("stop reports it, so the UI can go back to idle", () => {
  const { window, SP } = setup();
  const { p, log } = paraPlayer(window, SP);
  p.play(3);
  p.stop();
  assert.equal(log.at(-1), "stopped");
  assert.equal(p.index, 0);
  assert.equal(p.playing, false);
});
