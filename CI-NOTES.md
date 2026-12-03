# CI notes

A learning log from setting up GitHub Actions CI for MINT, a Chrome reader-view
extension, as a hands-on way to learn how CI works: builds, tests, caches,
runners, artifacts, merge gates and security scanning. The work was done step by
step with an AI coding agent (Claude Code), with a review checkpoint after each
phase. Every number here comes from a real run; anything not yet measured is
marked as such.

## Starting point (Phase 0)

- Plain JavaScript extension, Manifest V3. No build step, no npm, no tests, no
  linter, no workflows. One vendored library (Mozilla Readability 0.6.0).
- Existing scripts worth reusing: `tools/package.sh` (builds the store zip) and
  `tools/check_contrast.py` (fails if any theme falls below WCAG contrast
  targets). `package.sh` already runs the contrast check, so CI gets it for free.
- Repo is public. `main` had no branch protection; rulesets are available.
  The default Actions token was already read-only.

## Decisions

| Decision | Why |
|---|---|
| Add a `package.json` with **development-only** tools (ESLint, jsdom) | CI needs a linter and a way to run the reader code outside a browser. The shipped zip only contains `manifest.json`, `src/`, `vendor/` and icons, so none of this reaches users. |
| Test with Node's built-in runner + jsdom, not a real browser | jsdom simulates a browser DOM inside Node: fast (the 17 tests take under a second locally) and no network. A real-browser test is a separate, slower experiment (Phase 2d). |
| Test through the extension's public entry point | Extraction is private inside `reader.js`. Tests load a page, call `__mint.toggle()` exactly like the toolbar button does, and inspect what the reader shows. No extension code had to change to become testable. |
| Pin every action to a full commit SHA | A tag like `@v7` can be moved to different code by whoever controls the action's repo (or whoever compromised it). A SHA can't. The version is kept in a comment for humans. |
| `permissions: contents: read` on every workflow | If a step is ever compromised, the token it can steal can only read public code. |
| `persist-credentials: false` on checkout | By default checkout leaves the token in `.git/config`, where any later step could read it. Nothing here needs to push. |
| Never use `pull_request_target` | It runs with the base repo's write token and secrets even for pull requests from forks. Combined with checking out the fork's code, anyone could run code with the repo's credentials. Plain `pull_request` gives forks a read-only token and no secrets. |
| Pin the runner image (`ubuntu-24.04`, not `ubuntu-latest`) | `latest` moves to a new OS on GitHub's schedule, which can break a build that nobody changed. |

## Phase 1: basic pipeline

Workflow: `.github/workflows/ci.yml`, one job, runs on every pull request and
every push to `main`.

| Step | What it does |
|---|---|
| Check out code | Copies the repo onto the runner (a fresh Ubuntu virtual machine GitHub creates for this run and throws away afterwards). |
| Set up Node.js | Installs Node 26. Caching deliberately off for now (Phase 2a). |
| Install dependencies | `npm ci`: installs the exact versions in `package-lock.json`, so every run uses identical tools. |
| Lint | ESLint checks our JavaScript for likely bugs. The vendored library is skipped. |
| Validate | `tools/validate_manifest.mjs` checks Manifest V3 rules, that only the three promised permissions are requested, and that every referenced file exists. `tools/check_vendor_hash.mjs` checks Readability.js is unmodified. |
| Unit tests | 17 tests: extraction on the local fixture page, rejection of non-articles and short pages, removal of ads and "related" boxes, the HTML sanitizer, and settings validation. |
| Build | `tools/package.sh`: contrast check, then the store zip. |
| Upload artifact | Attaches the zip to the run so anyone can download exactly what CI built. Kept 14 days. |

### Findings while building it

- **First lint run: 1 error, a false positive.** ESLint's `no-control-regex`
  flagged `sanitize.js`, which strips control characters on purpose (so
  `java\0script:` can't sneak past the `javascript:` check). Turned the rule
  off for that one file, with a comment explaining why, instead of editing the
  extension.
- **Checking the tests can fail.** All 17 tests passed first time, which on its
  own proves little. Temporarily disabling the sanitizer's event-handler removal
  made 2 tests fail, as they should. Change reverted.

### Run times

First run, [PR #4](https://github.com/NicoBoutmy/mint/pull/4), run
`47211881547`, 2026-12-03, `ubuntu-24.04` GitHub-hosted runner, no cache.
Result: **passed first time**. GitHub reports step times in whole seconds,
so steps under 1 s show as 0.

| Phase | Time |
|---|---|
| Waiting for a runner (queued) | 3 s |
| Set up job + checkout | 2 s |
| Set up Node.js | 3 s |
| Install dependencies (`npm ci`, no cache) | 3 s |
| Lint + validate | under 1 s |
| Unit tests | 2 s |
| Build zip + upload artifact | 1 s |
| **Job total (start to finish, as GitHub reports it)** | **21 s** |
| **Run total (created to completed)** | **25 s** |

The steps add up to about 12 s; the remaining ~9 s of the job is GitHub's own
teardown after the last step. Artifact: `mint-extension-zip`, 57,208 bytes,
expires after 14 days.

Takeaway: for a project this small, the fixed costs (getting a machine,
installing Node) are as large as the actual work. Installing dependencies took
3 s, so caching will have little to win here; Phase 2a measures that.
