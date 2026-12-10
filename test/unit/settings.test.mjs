// Settings validation: whatever is in storage (old versions, corruption,
// hand edits), the reader only ever sees allowed values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage } from "./helpers.mjs";

const S = loadPage("<!doctype html><body></body>").__mintNS.settings;
// jsdom objects come from another realm, so compare as plain JSON.
const plain = (o) => JSON.parse(JSON.stringify(o));

test("missing or non-object input gives the defaults", () => {
  for (const raw of [undefined, null, "dark", 42]) {
    assert.deepEqual(plain(S.validate(raw)), plain(S.DEFAULTS));
  }
});

test("valid values are kept", () => {
  const raw = {
    fontSize: 24, theme: "dark", font: "charter", width: "wide", spacing: "loose",
    listenRate: "1.5", listenHighlight: false, listenVoices: { en: "Ava (Premium)", fr: "Amélie" }, listenTipSeen: true,
  };
  assert.deepEqual(plain(S.validate(raw)), raw);
});

test("unknown values fall back to the default for that field only", () => {
  const out = S.validate({ theme: "neon", font: "comic-sans", width: "wide" });
  assert.equal(out.theme, S.DEFAULTS.theme);
  assert.equal(out.font, S.DEFAULTS.font);
  assert.equal(out.width, "wide");
});

test("font size is clamped and rounded", () => {
  assert.equal(S.validate({ fontSize: 99 }).fontSize, S.FONT_SIZE.max);
  assert.equal(S.validate({ fontSize: 2 }).fontSize, S.FONT_SIZE.min);
  assert.equal(S.validate({ fontSize: "21.6" }).fontSize, 22);
  assert.equal(S.validate({ fontSize: "big" }).fontSize, S.DEFAULTS.fontSize);
});

test("listen speed and switches only take allowed values", () => {
  assert.equal(S.validate({ listenRate: 1.25 }).listenRate, "1.25"); // numbers are accepted
  assert.equal(S.validate({ listenRate: "3" }).listenRate, S.DEFAULTS.listenRate);
  assert.equal(S.validate({ listenHighlight: "no" }).listenHighlight, true);
  assert.equal(S.validate({ listenTipSeen: 1 }).listenTipSeen, false);
});

test("remembered voices keep only language codes and short voice ids", () => {
  const raw = JSON.parse('{"__proto__": "x", "en": "Ava", "EN": "x", "english": "x", "fr": "", "de": 5, "es": "' + "v".repeat(201) + '"}');
  assert.deepEqual(plain(S.validate({ listenVoices: raw }).listenVoices), { en: "Ava" });
  assert.deepEqual(plain(S.validate({ listenVoices: ["en"] }).listenVoices), {});
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`l${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, "v"]));
  assert.equal(Object.keys(S.validate({ listenVoices: many }).listenVoices).length, 40);
});
