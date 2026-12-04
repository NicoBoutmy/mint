// Links in the reader: links to other pages open in a new tab (so the
// article isn't replaced), links within the page and non-web links don't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage, openReader } from "./helpers.mjs";

// The page lives at http://localhost/test/page.html (see helpers.mjs).
const para = "This paragraph is long enough to count as real article text for the reader. ".repeat(6);
const PAGE = `<!doctype html><title>Links</title><body><article><h1>Links</h1>
  <p>${para}</p>
  <p>${para}
    <a id="external" href="https://example.org/story">external</a>
    <a id="relative" href="/other-article.html">relative</a>
    <a id="framed" href="https://example.org/x" target="_self" rel="opener">page set its own target</a>
    <a id="footnote" href="#fn1">1</a>
    <a id="same-page" href="http://localhost/test/page.html#fn1">same page, full URL</a>
    <a id="placeholder" href="#">placeholder</a>
    <a id="mail" href="mailto:editor@example.org">mail</a>
  </p>
  <p>${para}</p>
  <ol><li id="fn1">A footnote. ${para}</li></ol>
  </article></body>`;

async function links() {
  const content = (await openReader(loadPage(PAGE))).querySelector(".cr-content");
  assert.ok(content, "the page was accepted as an article");
  return (id) => content.querySelector(`#${id}`);
}

test("links to other pages open in a new tab, without opener or referrer", async () => {
  const link = await links();
  for (const id of ["external", "relative", "framed"]) {
    assert.equal(link(id).getAttribute("target"), "_blank", `#${id} target`);
    assert.equal(link(id).getAttribute("rel"), "noopener noreferrer", `#${id} rel`);
  }
});

test("links within the page being read stay in the reader", async () => {
  const link = await links();
  for (const id of ["footnote", "same-page", "placeholder"]) {
    assert.equal(link(id).hasAttribute("target"), false, `#${id} has no target`);
  }
});

test("non-web links keep the browser's default behaviour", async () => {
  const link = await links();
  assert.equal(link("mail").hasAttribute("target"), false);
});
