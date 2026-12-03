// The sanitizer: Readability's output is still page-controlled HTML, so
// anything that can run code, submit data or embed another page must go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage } from "./helpers.mjs";

const window = loadPage("<!doctype html><body></body>");
const { document } = window;
const NS = window.__mintNS;

function clean(html) {
  const div = document.createElement("div");
  div.append(NS.sanitize(html, document));
  return div;
}

test("scripts, styles, forms and embeds are dropped", () => {
  const out = clean(`<p>keep</p><script>alert(1)</script><style>p{}</style>
    <form><input name="x"><button>Go</button></form><iframe src="https://example.com"></iframe>
    <object data="x"></object><embed src="x"><svg><use href="#x"></use></svg>`);
  assert.equal(out.querySelector("script, style, form, input, button, iframe, object, embed, use"), null);
  assert.equal(out.querySelector("p").textContent, "keep");
});

test("event handlers, inline styles and classes are stripped", () => {
  const out = clean(`<p onclick="x()" onmouseover="y()" style="color:red" class="ad" tabindex="0" contenteditable>t</p>`);
  const p = out.querySelector("p");
  assert.deepEqual(p.getAttributeNames(), []);
});

test("javascript: and vbscript: URLs are removed, even when obfuscated", () => {
  const out = clean(`
    <a id="a" href="javascript:alert(1)">a</a>
    <a id="b" href=" JaVaScRiPt:alert(1)">b</a>
    <a id="c" href="java&#x09;script:alert(1)">c</a>
    <a id="d" href="vbscript:msgbox(1)">d</a>
    <a id="ok" href="https://example.com/">ok</a>`);
  for (const id of ["a", "b", "c", "d"]) {
    assert.equal(out.querySelector(`#${id}`).hasAttribute("href"), false, `#${id} href removed`);
  }
  assert.equal(out.querySelector("#ok").getAttribute("href"), "https://example.com/");
});

test("data: URLs are allowed only for inline images", () => {
  const out = clean(`
    <img id="png" src="data:image/png;base64,iVBORw0KGgo=">
    <img id="html" src="data:text/html;base64,PHNjcmlwdD4=">
    <a id="link" href="data:text/html,<script>alert(1)</script>">x</a>`);
  assert.ok(out.querySelector("#png").getAttribute("src").startsWith("data:image/png"));
  assert.equal(out.querySelector("#html").hasAttribute("src"), false);
  assert.equal(out.querySelector("#link").hasAttribute("href"), false);
});

test("images get an alt attribute and async decoding", () => {
  const img = clean(`<img src="a.png">`).querySelector("img");
  assert.equal(img.getAttribute("alt"), "");
  assert.equal(img.getAttribute("decoding"), "async");
});
