// Extraction: the full reader pipeline (Readability, clutter removal,
// sanitizing, rendering) run on the local fixture pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadFixture, loadPage, openReader } from "./helpers.mjs";

test("article page: reader opens with the title, byline and reading time", async () => {
  const window = loadFixture("fixture-article.html");
  const shadow = await openReader(window);
  assert.ok(shadow, "reader host was added to the page");
  assert.equal(shadow.querySelector(".cr-title").textContent, "Why the Humble Paperback Changed Reading");
  const meta = [...shadow.querySelectorAll(".cr-meta")].map((p) => p.textContent);
  assert.ok(meta.some((m) => m.includes("Alex Example")), `byline in ${JSON.stringify(meta)}`);
  assert.match(shadow.querySelector(".cr-time").textContent, /^\d+ min read$/);
  assert.equal(window.__mint.isOpen(), true);
});

test("article page: body text is kept, page furniture is not", async () => {
  const shadow = await openReader(loadFixture("fixture-article.html"));
  const text = shadow.querySelector(".cr-content").textContent;
  assert.match(text, /The paperback changed that arrangement quietly/);
  assert.match(text, /A format built for movement/);
  for (const junk of ["ADVERTISEMENT", "We use cookies", "Trending", "© The Example Review"]) {
    assert.doesNotMatch(text, new RegExp(junk), `"${junk}" should not be in the reader`);
  }
});

test("article page: in-article sponsored and related boxes are removed", async () => {
  const shadow = await openReader(loadFixture("fixture-article.html"));
  const text = shadow.querySelector(".cr-content").textContent;
  assert.doesNotMatch(text, /Spring sale/, "box labelled Sponsored");
  assert.doesNotMatch(text, /Add The Example Review to your home screen/, "data-nosnippet card");
  assert.doesNotMatch(text, /The pocket book that went to war/, "Read more box");
  assert.doesNotMatch(text, /Ten covers that defined an era/, "link list");
});

test("article page: lazy-loaded image gets its real source", async () => {
  const shadow = await openReader(loadFixture("fixture-article.html"));
  const srcs = [...shadow.querySelectorAll(".cr-content img")].map((i) => i.getAttribute("src"));
  assert.ok(srcs.some((s) => s.endsWith("icons/icon48.png")), `img srcs: ${JSON.stringify(srcs)}`);
});

test("non-article page: reader shows the 'not an article' message", async () => {
  const shadow = await openReader(loadFixture("fixture-nonarticle.html"));
  assert.equal(shadow.querySelector(".cr-article"), null);
  assert.match(shadow.querySelector(".cr-empty h1").textContent, /doesn't look like an article/);
});

test("short page under 150 words is rejected", async () => {
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
  const window = loadPage(`<!doctype html><title>Short</title><body><article><h1>Short</h1><p>${words}</p></article></body>`);
  const shadow = await openReader(window);
  assert.ok(shadow.querySelector(".cr-empty"), "short page is treated as not an article");
});

test("toggling twice closes the reader and restores the page", async () => {
  const window = loadFixture("fixture-article.html");
  await window.__mint.toggle();
  await window.__mint.toggle();
  assert.equal(window.__mint.isOpen(), false);
  assert.equal(window.document.querySelector("[data-mint]"), null);
  assert.equal(window.document.documentElement.style.getPropertyValue("overflow"), "");
});

test("hostile article content is neutralised end to end", async () => {
  const para = "This paragraph is long enough to count as real article text for the reader. ".repeat(6);
  const window = loadPage(`<!doctype html><title>Hostile</title><body><article><h1>Hostile</h1>
    <p>${para}</p>
    <p onclick="alert(1)">${para}<a href="javascript:alert(1)">click</a></p>
    <p>${para}<img src="x.png" onerror="alert(1)"></p>
    <iframe src="https://example.com/embed"></iframe>
    </article></body>`);
  const content = (await openReader(window)).querySelector(".cr-content");
  assert.ok(content, "the page was accepted as an article");
  assert.equal(content.querySelector("[onclick], [onerror]"), null, "event handlers removed");
  assert.equal(content.querySelector("iframe, script"), null, "embeds removed");
  for (const a of content.querySelectorAll("a")) {
    assert.doesNotMatch(a.getAttribute("href") || "", /^javascript:/i);
  }
});
