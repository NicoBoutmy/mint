// End-to-end: the real extension, loaded unpacked into Chromium, opens the
// reader view on a local article page.
//
// What this can't do: click the toolbar icon or press Alt+Shift+R. Those are
// browser UI, outside the page, and automation can't reach them. They are
// also what grants activeTab. So the test copy of the extension gets a host
// permission for the test page's address only, and the test then runs the
// same injection the click handler in src/background.js runs. The shipped
// manifest.json is never modified.
//
// No network: the test page and its image are served from the local files
// by Playwright's request interception, and every other request is aborted.
import { test, expect, chromium } from "@playwright/test";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ORIGIN = "http://mint-e2e.test";
const PAGE = `${ORIGIN}/article.html`;

let context, extDir, profileDir;

test.beforeAll(async () => {
  // Build the test copy: same files the zip ships, plus a host permission.
  extDir = mkdtempSync(join(tmpdir(), "mint-ext-"));
  for (const p of ["manifest.json", "src", "vendor", "icons"]) cpSync(join(ROOT, p), join(extDir, p), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
  manifest.host_permissions = [`${ORIGIN}/*`];
  writeFileSync(join(extDir, "manifest.json"), JSON.stringify(manifest, null, 2));

  profileDir = mkdtempSync(join(tmpdir(), "mint-profile-"));
  context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium", // full Chromium: the headless shell can't load extensions
    headless: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });

  // Serve the fixture page without its own <script> tags: the fixture loads
  // the reader scripts itself for manual testing, and here only the
  // extension's copy should run.
  const article = readFileSync(join(ROOT, "test/fixture-article.html"), "utf8")
    .replace(/<script\b[\s\S]*?<\/script>/gi, "");
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort(); // no network, ever
    if (url.pathname === "/article.html") return route.fulfill({ contentType: "text/html", body: article });
    if (url.pathname === "/img/shelf.png") return route.fulfill({ path: join(ROOT, "test/img/shelf.png") });
    return route.fulfill({ status: 404, body: "" });
  });
});

test.afterAll(async () => {
  await context?.close();
  for (const d of [extDir, profileDir]) if (d) rmSync(d, { recursive: true, force: true });
});

test("reader view opens on an article page in real Chromium", async () => {
  // The extension's service worker. Waiting for the event (rather than
  // assuming it is already running) avoids a startup race.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));

  // A unique address per test, so the lookup below finds exactly this tab
  // even if more tests (and tabs) are added to this file later.
  const url = `${PAGE}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const page = await context.newPage();
  await page.goto(url);
  await expect(page).toHaveTitle(/Humble Paperback/);
  await expect(page.locator("[data-mint]")).toHaveCount(0);

  // What the toolbar click does (src/background.js): inject READER_FILES,
  // in order, into the tab, then call toggle(). READER_FILES is read from
  // the service worker itself, so this can't drift from the real list.
  const result = await worker.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({ url });
    if (tabs.length !== 1) throw new Error(`expected 1 tab at ${url}, found ${tabs.length}`);
    const target = { tabId: tabs[0].id };
    await chrome.scripting.executeScript({ target, files: READER_FILES });
    await chrome.scripting.executeScript({ target, func: () => globalThis.__mint.toggle() });
    // Read the reader's closed shadow root from the extension's side.
    const [{ result }] = await chrome.scripting.executeScript({
      target,
      func: () => {
        const host = document.querySelector("[data-mint]");
        const shadow = host && chrome.dom.openOrClosedShadowRoot(host);
        return {
          isOpen: globalThis.__mint.isOpen(),
          title: shadow?.querySelector(".cr-title")?.textContent,
          time: shadow?.querySelector(".cr-time")?.textContent,
          text: shadow?.querySelector(".cr-content")?.textContent ?? "",
          pageOverflow: getComputedStyle(document.documentElement).overflow,
        };
      },
    });
    return result;
  }, url);

  expect(result.isOpen).toBe(true);
  expect(result.title).toBe("Why the Humble Paperback Changed Reading");
  expect(result.time).toMatch(/^\d+ min read$/);
  expect(result.text).toContain("A format built for movement");
  expect(result.text).not.toContain("Spring sale"); // sponsored box removed
  expect(result.pageOverflow).toBe("hidden"); // page behind the reader can't scroll

  // The overlay really covers the window (computed by real layout, which
  // jsdom in the unit tests can't do).
  const box = await page.locator("[data-mint]").boundingBox();
  const viewport = page.viewportSize();
  expect(box.width).toBe(viewport.width);
  expect(box.height).toBe(viewport.height);

  await page.screenshot({ path: test.info().outputPath("reader.png") });
  await page.close();
});

test("Listen reads aloud with a local voice, or says why it can't", async () => {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const url = `${PAGE}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const page = await context.newPage();
  await page.goto(url);

  const result = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: READER_FILES });
    // Same isolated world as the reader: silence it, and record what it says.
    await chrome.scripting.executeScript({
      target,
      func: () => {
        const Real = globalThis.SpeechSynthesisUtterance;
        globalThis.SpeechSynthesisUtterance = function (text) {
          const u = new Real(text);
          u.volume = 0;
          return u;
        };
        globalThis.__spoken = [];
        const speak = speechSynthesis.speak.bind(speechSynthesis);
        speechSynthesis.speak = (u) => {
          globalThis.__spoken.push({ local: u.voice && u.voice.localService, text: u.text });
          speak(u);
        };
      },
    });
    await chrome.scripting.executeScript({ target, func: () => globalThis.__mint.toggle() });
    const [{ result }] = await chrome.scripting.executeScript({
      target,
      func: async () => {
        const shadow = chrome.dom.openOrClosedShadowRoot(document.querySelector("[data-mint]"));
        const detected = await chrome.i18n.detectLanguage(shadow.querySelector(".cr-content").textContent);
        shadow.querySelector(".cr-listen").click();
        await new Promise((r) => setTimeout(r, 2000));
        // → skips to the next paragraph (only acts while Listen is active).
        const readingText = () => (shadow.querySelector(".cr-reading") || {}).textContent || null;
        const before = readingText();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 300));
        const after = readingText();
        const out = {
          skip: { before, after, bar: !shadow.querySelector(".cr-player").hidden },
          detected: detected.languages[0] && detected.languages[0].language,
          label: shadow.querySelector(".cr-listen").getAttribute("aria-label"),
          notice: shadow.querySelector(".cr-notice").textContent,
          spoken: globalThis.__spoken,
        };
        globalThis.__mint.toggle(); // close
        out.speakingAfterClose = speechSynthesis.speaking;
        return out;
      },
    });
    return result;
  }, url);

  // Chrome's on-device language detector works from the injected reader.
  expect(result.detected).toBe("en");
  if (result.spoken.length) {
    // Machines with voices (macOS, Windows): it speaks, only with local voices.
    expect(result.spoken[0].text).toBe("Why the Humble Paperback Changed Reading");
    expect(result.spoken.every((s) => s.local === true)).toBe(true);
    expect(result.label).toBe("Pause (P)");
    expect(result.skip.bar).toBe(true);
    expect(result.skip.after).not.toBeNull();
    expect(result.skip.after).not.toBe(result.skip.before);
  } else {
    // Headless Linux in CI usually has no voices at all.
    expect(result.notice).toMatch(/voice/);
  }
  expect(result.speakingAfterClose).toBe(false);
  await page.close();
});
