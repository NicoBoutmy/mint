# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

MINT ("Make It Nice to Read", formerly Hush) is a Manifest V3 reader-view extension for Chromium browsers (min Chromium 110). Plain JavaScript: no build step and no runtime dependencies apart from the vendored Readability. `package.json` holds development tools only (ESLint, jsdom); nothing from npm ships in the zip.

## Commands

```bash
python3 -m http.server 8765 --bind 127.0.0.1   # then open http://127.0.0.1:8765/test/fixture-article.html, press Alt+Shift+R
python3 tools/check_contrast.py                 # WCAG check of every theme in styles.js; exits non-zero on failure
sh tools/package.sh                             # runs the contrast check, then builds dist/mint-<version>.zip
sh tools/capture_store_images.sh                # store screenshots and promo tile via headless Chrome (needs the server above)
shasum -a 256 vendor/Readability.js             # must match the hash in vendor/README.md
npm ci                                          # dev tools only
npm run lint                                    # ESLint (vendor/ excluded)
npm run validate                                # manifest.json rules + Readability.js hash
npm test                                        # unit tests (node:test + jsdom), test/unit/
npm run test:e2e                                # Playwright, real Chromium with the extension loaded (npx playwright install chromium first)
```

CI (`.github/workflows/`) runs the same commands on every pull request and push to `main`; comments in each workflow explain what each step does and why. Actions are pinned to full commit SHAs with the version in a comment, and every workflow sets minimal `permissions:`. Never use `pull_request_target`.

## Repository rules and releases

These are GitHub settings, not files: the settings are the source of truth, and this section may drift. Check them with `gh api repos/NicoBoutmy/mint/rulesets` (then `/rulesets/<id>`) and `gh api repos/NicoBoutmy/mint/immutable-releases`.

- **`main` is protected** (ruleset "Protect main", no bypass): no direct pushes, force pushes or deletion. Every change goes through a pull request, which needs the checks **Lint, test and package** (`ci.yml`) and **Trivy (vulnerabilities, secrets, misconfig)** (`security.yml`) to pass. The end-to-end job is not required. Pull requests that change only top-level `*.md` files skip the expensive steps but still report the required checks.
- **Trivy** (`security.yml`) also runs weekly. It fails on fixable CRITICAL/HIGH vulnerabilities, CRITICAL/HIGH secrets and failed CRITICAL/HIGH misconfiguration checks (`tools/trivy_gate.sh`). Trivy is a release binary verified by SHA-256, not `aquasecurity/trivy-action` (compromised in March 2026, GHSA-69fq-xp46-6x23). Upgrading means changing `TRIVY_VERSION` and `TRIVY_SHA256` together.
- **`v*` tags are protected** (ruleset "Protect release tags", no bypass): they can't be moved or deleted once pushed, so only tag a commit you mean to release.
- **Releases are immutable** once published.
- **To release:** bump `version` in `manifest.json` in a pull request and merge it; then tag that commit on `main` as `v<version>` and push the tag. `release.yml` refuses a tag that doesn't match `manifest.json` or isn't on `main`. It then builds the zip and publishes a GitHub release with the zip and its SHA-256. Uploading to the Chrome Web Store is manual.

Unit tests in `test/unit/` load the fixture pages into jsdom and inject the reader scripts in `READER_FILES` order (see `test/unit/helpers.mjs`). The fixture pages (`test/fixture-article.html`, `test/fixture-nonarticle.html`) load the reader scripts directly, with `test/shim.js` standing in for `chrome.storage` (via localStorage). The shim also forces shadow roots open, and it accepts URL params that preset state for screenshots: `?reader=1&theme=dark&font=charter&size=22&width=wide&spacing=loose&popover=1&scroll=400`.

To test the real extension: load it unpacked from `chrome://extensions`, click reload on the extension's card after edits, then reload the tab.

## Architecture

- **No content scripts, no host permissions.** `src/background.js` handles the toolbar icon and the shortcut (`_execute_action`, which grants `activeTab`). It probes the tab for `globalThis.__mint`, injects `READER_FILES` if that is missing, then calls `__mint.toggle()`. If injection fails (chrome:// pages, the Web Store, the PDF viewer), it shows a "–" badge for 2 seconds.
- **Injection order matters.** `vendor/Readability.js` → `settings.js` → `sanitize.js` → `styles.js` → `speech.js` → `reader.js`. The modules are IIFEs that register on a shared namespace, `globalThis.__mintNS` (`NS.settings`, `NS.sanitize`, `NS.styles`, `NS.speech`), and `reader.js` consumes them. If you add a reader file, update `READER_FILES` in `background.js`, the `<script>` tags in both test fixtures **and** `SCRIPTS` in `test/unit/helpers.mjs`.
- **Extraction** (`reader.js`): it clones the document, promotes lazy-loaded image attributes, runs Readability, and rejects anything under 150 words (CJK-aware count). The output is then passed through `sanitize.js`, which parses it in an inert DOMParser document and strips scripts, forms, embeds, event handlers, `style`/`class` and unsafe URLs before display.
- **Rendering**: the overlay lives in a closed shadow root on a `[data-mint]` host element. The CSS is a JS string in `styles.js`, deliberately, so that there are no `web_accessible_resources`. Themes are CSS custom-property blocks on `.cr-root[data-theme=…]`, and `check_contrast.py` parses these with regexes, so keep that format (6-digit hex values, same selector shape).
- **Listen** (`speech.js`, spec in `docs/listen-spec.md`): reads the article aloud with `speechSynthesis`. Every utterance goes through `speakLocal()`, which refuses any voice whose `localService` isn't true: online voices would send the text off the device. Pause is `cancel()` plus the current sentence index (Chrome's `pause()`/`resume()` are unreliable), with a generation counter so events from cancelled utterances are ignored. Unit tests use the fake engine in `test/unit/helpers.mjs` (`installFakeSpeech`).
- **Settings** (`settings.js`): `chrome.storage.local` under the key `readerSettings`. Every read goes through `validate()` against the allowed-value lists, and saves are debounced. Adding an option means adding it to those lists, to `DEFAULTS` and to `validate()`.

## Constraints to preserve

- Privacy promise (README, `store/PRIVACY.md`, store listing): no network requests, no analytics, no sync, and permissions limited to `activeTab`, `scripting` and `storage`. Fonts are system stacks only, because web fonts would mean network requests. Any change to permissions or data handling must also update `store/PRIVACY.md` and `store/STORE_LISTING.md`.
- `vendor/Readability.js` is vendored **unmodified** (0.6.0). Don't edit it. Upgrades replace the file and update the version and hashes in `vendor/README.md`.
- Body text must reach a 7:1 contrast ratio, muted text and links 4.5:1, and the accent 3:1, in every theme. `package.sh` refuses to build if they don't.
- The version lives only in `manifest.json`. The packaged zip contains only `manifest.json`, `src/`, `vendor/` and the four icon PNGs. Icons are generated from `icons/source/` by `tools/make_icons.py`.
