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
  const raw = { fontSize: 24, theme: "dark", font: "charter", width: "wide", spacing: "loose" };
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

// DELIBERATELY WRONG (merge-gate demo): the real maximum font size is 28.
test("font size can go up to 30 (deliberately wrong expectation)", () => {
  assert.equal(S.validate({ fontSize: 30 }).fontSize, 30);
});
