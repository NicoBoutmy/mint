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
