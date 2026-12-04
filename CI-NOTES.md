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

## Phase 2a: caching (is the pipeline slow?)

**Change:** `actions/setup-node` with `cache: npm`. It saves npm's download
folder (`~/.npm`, about 6 MB here) to GitHub's cache storage at the end of a run,
under a key built from a hash of `package-lock.json`. The next run with the same
lock file restores it, so `npm ci` doesn't have to download packages again.
Changing any dependency changes the hash, so a stale cache is never used.

**Method:** 3 cold runs before caching existed. 1 run with caching turned on but
nothing cached yet (a "miss": it builds and saves the cache). Then the same
commit re-run 3 times (cache "hit": logs say `Cache restored successfully`).
Times in seconds, as GitHub reports them (whole seconds).

| Run | Cache | Set up Node.js | npm ci | Job | Whole run |
|---|---|---|---|---|---|
| `47211881547` (PR #4) | off | 3 | 3 | 21 | 25 |
| `47212037002` (PR #4) | off | 5 | 4 | 26 | 30 |
| `47215923707` (main) | off | 6 | 4 | 28 | 31 |
| `47216091120` attempt 1 (PR #5) | miss, then saved | 0 | 2 | 13 | 17 |
| `47216091120` attempt 2 | hit | 7 | 3 | 26 | 34 |
| `47216091120` attempt 3 | hit | 5 | 3 | 18 | 25 |
| `47216091120` attempt 4 | hit | 7 | 3 | 26 | 33 |

Averages: **cold 29 s** per run; **warm 31 s** per run. The fastest run of all
(17 s) was the cache miss.

**Result: caching did not make this pipeline faster.** Why:

- There is almost nothing to download: 4 development packages, a few MB. `npm ci`
  took 2–4 s with or without the cache.
- Restoring the cache is not free. Log timestamps show the restore itself took
  about 2 s, about the same as downloading the packages directly.
- Node is not what's slow either: GitHub's Ubuntu image already has Node 26
  installed (`Found in cache @ /opt/hostedtoolcache/node/26.13.1`), with or
  without our cache.
- **Run-to-run noise is bigger than any saving.** The same commit, re-run with an
  identical setup, took 25–34 s. "Set up Node.js" alone varied from 0 to 7 s.
  Shared virtual machines simply vary. One run is not a measurement; compare
  averages of several.

**When caching does matter:** projects with hundreds of dependencies (a typical
web app's `npm ci` takes 30–90 s cold), compiled languages (Rust, Java, C++
builds) and large downloads such as browser binaries. That last one will be
relevant for Playwright in Phase 2d.

**Other things learned about caches:**
- A pull request's cache is only visible to that pull request's branch, while a
  cache saved on `main` is visible to every branch. So a malicious pull request
  can't plant a poisoned cache that `main` later uses.
- Caches count against a 10 GB per-repo limit and are evicted after 7 days
  unused. They are listed under the repo's Actions tab → Caches.

## Phase 2b: cost controls (is the pipeline expensive?)

Two changes, both about not doing work nobody needs.

**1. Cancel outdated runs.** A `concurrency` rule groups runs by pull request.
When a new commit is pushed, the run for the previous commit is cancelled,
because its result no longer matters. Pushes to `main` are never cancelled:
every commit on `main` should have a complete result.

Test on [PR #6](https://github.com/NicoBoutmy/mint/pull/6): three pushes 10 s
and 7 s apart.

| Run | Commit | Result | Time used before stopping |
|---|---|---|---|
| `47217269894` | 1st push | cancelled | 11 s (4 steps done) |
| `47217299448` | 2nd push | cancelled | 2 s (no steps done) |
| `47217319674` | 3rd push | passed | 12 s |

Without the rule, all three would have run to completion, about 3× the work for
one useful result.

**2. Skip the work on docs-only changes.** The obvious tool is a `paths-ignore`
filter on the workflow, but that has a trap: a skipped workflow never reports a
status, and once the check is required (Phase 2c), a pull request waiting for a
check that never arrives can't be merged. So the workflow always runs, and its
first step lists the files the pull request changed:

- **Only top-level Markdown files** (README.md, CI-NOTES.md, CLAUDE.md): the job
  skips install, lint, tests and build, and reports success.
- **Anything else:** full run. That includes `vendor/README.md`, which holds the
  Readability hash the validate step checks, so it isn't "just docs". Pushes to
  `main` always get a full run.

Testing the filter before trusting it caught a problem, but in my local shell
rather than the workflow: `grep` there was a wrapper function that treated `-q`
differently, so a code change looked docs-only. In plain bash (what the runner
uses) all six test cases came out right. Lesson: test scripts in the same shell
CI uses.

Test on [PR #7](https://github.com/NicoBoutmy/mint/pull/7), which changed only
this file. Run `47217471375`: the check reported **success**, the log says
`Docs only: skipping lint, tests and build.`, and the seven work steps show as
skipped. Job time **10 s**, whole run 15 s, against 12 s for the full job in
run `47217319674` a few minutes earlier. The saving is small because the work
itself is small here. Most of a run is getting a machine and checking out the
code, which no filter can skip. In a pipeline with a 10-minute test suite, the
same filter would save almost all of it.

**Where to see usage and cost:**
- Per run: the run's summary page has a **Usage** link with each job's run time
  and its *billable* time.
- Per account: your profile picture → **Settings** → **Billing and licensing** →
  **Usage**, filterable by product (Actions) and repository.
- For this repo every run so far reports **0 ms billable**
  (`run_duration_ms: 16000`, `billable total_ms: 0` for run `47217319674`):
  standard GitHub-hosted runners are free for public repositories. On a private
  repo the same minutes would count against the plan's monthly allowance. Larger
  runners, macOS runners and artifact/cache storage beyond the free tier cost
  money even on public repos.

## Phase 2c: merge gate (can broken code reach `main`?)

Until now, passing CI was a convention: nothing stopped a direct push to `main`
or a merge with a red check. GitHub showed a "main isn't protected" warning.

**The ruleset** (created by hand in Settings → Rules → Rulesets, then read back
through the API to confirm), named `Protect main`, active on the default branch:

| Rule | Effect |
|---|---|
| Restrict deletions | `main` can't be deleted |
| Block force pushes | `main`'s history can't be rewritten |
| Require a pull request, 0 approvals | Every change goes through a pull request. 0 approvals because a solo maintainer can't approve their own pull request; a team would set 1 or more |
| Require status check `Lint, test and package` (from GitHub Actions) | A pull request can only merge once that check has passed on its latest commit |
| Bypass list: empty | The rules apply to the repo owner too |

"Require branches to be up to date" was left off: on a one-person repo it only
adds re-runs. On a busy team repo it stops two pull requests that pass on their
own but break together.

**The test**, on [PR #8](https://github.com/NicoBoutmy/mint/pull/8):

1. PR #6 merged through the gate first (check passed, merge allowed).
2. PR #8 added a test with a deliberately wrong expectation (maximum font size
   30; the real maximum is 28). Run `47220648795` failed at "Unit tests":
   `Expected values to be strictly equal: actual: 28, expected: 30`. Build and
   upload were skipped, so no package came out of broken code.
3. GitHub marked the pull request `BLOCKED`. Trying to merge it from the command
   line was refused: *"the base branch policy prohibits the merge."*
4. A second commit removed the wrong test. Trying to merge right after pushing
   was **refused again**: the new commit's check hadn't finished. The gate always
   looks at the *latest* commit, so a green result from an older commit can't be
   reused.
5. Run `47221556235` passed (17 tests, all 13 steps succeeded), the pull request
   became `CLEAN`, and the merge went through.

The pull request's final diff is empty (the wrong test was added, then removed).
The docs-only filter treats "no changed files" as code and runs everything, which
is the safe default.

## Phase 2d: an end-to-end test in a real browser (how much slower?)

**What it does:** `test/e2e/reader.spec.mjs` (Playwright) builds a temporary copy
of the extension, loads it into real Chromium, opens the fixture article and
opens the reader. It then checks the title, reading time, body text, that the
sponsored box is gone, that the page behind can't scroll, and that the overlay
covers the whole window. That last check needs real layout, which jsdom in the
unit tests doesn't have. It runs as a separate job,
`End-to-end (Playwright, Chromium)`, in parallel with the required check, and is
**not required** for merging.

**Its limit, stated plainly:** automation can't click the toolbar icon or press
Alt+Shift+R. Those are browser UI, and they are what grants `activeTab`. So the
test copy (never the shipped `manifest.json`) gets a host permission for the
test page's address only, and the test runs the same injection that the click
handler in `background.js` runs. The click itself stays untested and is checked
by hand before a release.

**No network:** Playwright intercepts every request. The page and its image come
from local files, and anything else is aborted.

**What it caught that unit tests can't:** with `sanitize.js` temporarily removed
from `READER_FILES` in `background.js`, the e2e test failed (no reader title),
while all 17 unit tests still passed: they keep their own copy of the script
list. The e2e test reads the list from the real service worker.

### How much slower

| Run | e2e job | of which: install Chromium | the test itself | main check (same run) |
|---|---|---|---|---|
| `47223811014` (first) | 86 s | 65 s | 4 s | 10 s |
| `47224693576` attempt 1, `--no-shell` | 49 s | 22 s | 3 s | 23 s |
| `47224693576` attempt 2 | 49 s | 25 s | 4 s | 22 s |
| `47224693576` attempt 3 | 26 s | 15 s | 2 s | 18 s |

- **The test itself takes 2–4 s. Setting up the browser is the expensive
  part.** On the first run, three quarters of the job was installing Chromium.
- The first run's install log broke down as about 32 s of Linux libraries (via
  `apt`), 18 s downloading Chromium, and **14 s downloading a second browser
  build, the "headless shell", which this test can't use** (it can't load
  extensions). `--no-shell` removed it: the job average went from 86 s to 41 s
  over the next three runs.
- The jobs run in parallel, so the whole run now takes about as long as the e2e
  job: roughly 2× the old pipeline, down from 3–4×.

**Browser caching: tried on paper, not added.** Caching `~/.cache/ms-playwright`
could save the ~15–20 s Chromium download, but the cache would have to restore the
browser folder (377 MB unpacked on a Mac; the Linux size wasn't measured), which
also takes time, and the `apt` libraries (the biggest part) can't be
cached that way. Playwright's own documentation advises against caching
browsers for this reason. Removing a download we didn't need was worth more
than caching one we do.

### Flakiness

None observed: 25 local runs (20 of them back to back, each in a fresh browser)
and 4 CI runs, all passed. The test was written to avoid the usual causes:

- **Startup races:** it waits for the extension's service worker to exist
  instead of assuming it's ready.
- **Timing:** it uses Playwright's auto-waiting assertions (`toHaveTitle`,
  `toHaveCount`), which retry until true or a timeout, never fixed `sleep`s.
- **Shared state:** a unique page address per test, and the page is closed
  afterwards. Probing showed the first version would have picked the wrong tab
  as soon as a second test was added to the file; fixed before it could flake.
- **The network:** none is used.
- **`retries: 0`:** a test that passes on the second try still has a bug, in
  the test or in the product. Automatic retries hide it.

On failure, CI uploads a Playwright trace (screenshots, DOM, console at each
step) as the `e2e-results` artifact, so an intermittent failure can be
diagnosed from that run alone.

## Phase 2e: security scanning with Trivy

Workflow: `.github/workflows/security.yml`. Runs `trivy fs` with the `vuln`,
`secret` and `misconfig` scanners on every pull request, every push to `main`,
and weekly (Monday 06:17 UTC). The weekly run matters because new
vulnerabilities are published every day: unchanged code can still become
vulnerable. Results go to the repo's **Security tab → Code scanning**. It
started **report-only** (findings never failed the job) and was switched to
**fail mode** after reviewing the first results (see the end of this section).

### Choosing a safe Trivy (advisory GHSA-69fq-xp46-6x23)

In March 2026 attackers used stolen credentials to force-push 76 of 77 version
tags of `aquasecurity/trivy-action`, and all 7 of `setup-trivy`, to
credential-stealing malware. They also published a malicious Trivy binary
(v0.69.4) and two malicious Docker images. Anyone using those tags ran the
malware on their next CI run. It's the "tags can be moved" risk from Phase 1,
at scale.

Decisions:

- **No Trivy action at all.** The workflow downloads the Trivy release binary
  from GitHub and checks it against a SHA-256 written in the workflow
  (`sha256sum -c`). If the file differs by one byte, the job stops before Trivy
  runs. No third-party action code runs.
- **Version v0.76.2**, not the newest v0.77.0. Every release since the attack is
  marked *immutable* by GitHub (assets can't be changed after publication), and
  every known Trivy advisory is fixed from v0.72.0 onward. v0.77.0 was 2 days
  old; v0.76.2 had been out 4 weeks. A cooling-off period gives the community
  time to spot a compromised release: the March one was caught within hours.
- **The hash was checked against two sources**, and they matched: GitHub's own
  digest of the release asset, and Trivy's published checksums file.
  `bc0fc726…fdbf`.
- **The SARIF upload** uses `github/codeql-action/upload-sarif`, pinned to the
  commit behind v4.39.5 (`915412ff…`). Its tag is an "annotated" tag, which
  points to a tag object rather than straight to code, so the commit underneath
  is what gets pinned.
- **Permissions:** the workflow is `contents: read`. The scan job adds only
  `security-events: write`, which uploading results needs. No secrets. Pull
  requests from forks can't upload (their token is read-only), so the upload
  step is skipped for them and the results stay in the log and artifact.

**What isn't pinned:** Trivy downloads its vulnerability database
(`mirror.gcr.io/aquasec/trivy-db`, 142 MB) and its checks bundle (235 KB) on
every run. That's data rather than code, and it has to be current to be
useful.

**Residual risk, stated plainly:** the binary's sigstore signature isn't
checked in CI. That would need a cosign installer, which is a third-party
action. The protections are the pinned hash, the immutable release, the
two-source check and the 4-week cooling-off period.

### What the scans found

| Run | Change | Packages checked | Vulns | Secrets | Misconfig | Job |
|---|---|---|---|---|---|---|
| `47226886060` | first scan | **0** | 0 | 0 | 0 | 26 s |
| `47227107444` | `--include-dev-deps` | 110 | 0 | 0 | 0 | 21 s |
| `47227303498` | + scanner self-test | 110 | 0 | 0 | 0 | 26 s |

- **The first clean result was hollow.** The log said `Suppressing dependencies
  for development and testing`: Trivy skips dev dependencies by default, and
  every npm package here is one, so it checked none. They never ship to users,
  but they run in CI, which is exactly where the Trivy attack struck. Fixed
  with `--include-dev-deps`.
- **The misconfiguration scanner had nothing to check:** `Detected config files
  num=0`. It knows Dockerfiles, Terraform, Kubernetes and similar, and this repo
  has none. It doesn't check GitHub Actions workflows. The workflows' safety
  comes from the rules in this document (pinning, permissions, no
  `pull_request_target`), checked by review.
- **Trivy can't see the vendored library.** `vendor/Readability.js` is a copied
  file without package metadata. Checked by hand in GitHub's advisory database:
  one advisory for `@mozilla/readability` (GHSA-3p6v-hrg8-8qj7, low, a regex
  denial of service), affecting versions below 0.6.0. We ship 0.6.0, so it
  doesn't apply.
- **Real findings: none. False positives: none.**

**Self-test:** a scan that finds nothing is only reassuring if the scanner
works. Every run now plants a known-vulnerable package (lodash 4.17.20,
CVE-2021-23337) and a randomly generated fake GitHub token in a temporary
folder outside the repo, and fails if Trivy misses either. It passed on run
`47227303498`. The failure branch itself (Trivy missing one) hasn't been
exercised; it's two plain `jq` checks.

**GitHub's own security features** (checked through the API): secret scanning
and push protection are **on**, which GitHub does by default for public repos.
They'd block a real token at `git push` time, before CI even runs. Dependabot
alerts were **off** at this point. They were turned on after the 1.1.0 release
(0 open alerts), so GitHub now also warns directly when one of the npm
packages gets a new advisory. Private vulnerability reporting was turned on at
the same time, so anyone who finds a security problem in MINT can report it
privately instead of in a public issue.

### Switching to fail mode

After reviewing the baseline (Security tab: 0 open alerts, Trivy listed as a
tool), the scan was switched from report-only to blocking
([PR #12](https://github.com/NicoBoutmy/mint/pull/12)). The scan still never
fails by itself: everything is uploaded to the Security tab first, and a last
step, `tools/trivy_gate.sh`, decides what blocks. It blocks on:

- **vulnerabilities rated CRITICAL or HIGH that have a fixed version.**
  Blocking on ones nobody can fix yet would block every pull request until
  someone upstream ships a fix. Those stay visible in the Security tab;
- **secrets rated CRITICAL or HIGH** (the fix is always available: remove the
  secret and rotate it);
- **failed CRITICAL or HIGH misconfiguration checks.**

The gate was tested locally on four sample result files before use. A LOW
finding, a CRITICAL finding with no fix, and a passed check all went through.
A fixable HIGH, a leaked token and a failed check were all blocked.

**Demo**, [PR #13](https://github.com/NicoBoutmy/mint/pull/13), deliberately
adding `lodash` 4.17.20 as a dev dependency:

1. Run `47233224299`: the gate failed the job on **2 blocking findings**,
   CVE-2021-23337 and CVE-2026-4800 (both HIGH, fixed in 4.17.21 and 4.18.0).
   The Security tab also got two **medium** findings (CVE-2020-28500,
   CVE-2025-13465), which didn't block, as designed. The upload happened before
   the gate step failed, so nothing was lost.
2. GitHub rated the pull request **UNSTABLE**, not blocked: a failed check that
   no rule requires is only a warning. Same lesson as Phase 2c.
3. The check `Trivy (vulnerabilities, secrets, misconfig)` was added to the
   `Protect main` ruleset, next to `Lint, test and package`. We didn't pick the
   separate check named just `Trivy`: that's GitHub's code-scanning summary, and
   it reacts to any new alert, medium ones included, rather than to our rules.
4. The pull request became **BLOCKED**, and a merge attempt was refused: *"the
   base branch policy prohibits the merge."* Closed without merging.

Required checks on `main` now: `Lint, test and package` and
`Trivy (vulnerabilities, secrets, misconfig)`. The end-to-end test stays
optional.


## Phase 3: releases from version tags

Workflow: `.github/workflows/release.yml`, triggered only by pushing a tag
that starts with `v`.

**Tags versus releases.** A *tag* is a git label fixed to one commit ("v1.0.2
is this exact snapshot"); it lives in the repository. A *release* is a GitHub
page built on a tag, with notes and downloadable files. Every release has a tag;
a tag doesn't need a release.

**How releasing works now:**

1. Features merge to `main` through pull requests and the required checks.
2. When it's time to ship, a small pull request bumps the version in
   `manifest.json` (the only place the version lives).
3. A person tags that merged commit, e.g. `v1.1.0`. Tagging is deliberate: it's
   a product decision, not something CI guesses.
4. The workflow's **build job** (read-only) checks that the tag equals `v` + the
   manifest version **and** that the tagged commit is on `main`, then lints,
   tests, builds the zip and records its SHA-256.
5. A separate **publish job** with `contents: write` creates the release and
   attaches the zip and checksum. It has no checkout and runs no npm packages,
   so the build tools never see the write token. This is the first and only
   place in the pipeline with write access.
6. Uploading to the Chrome Web Store stays manual.

**Guards, tested before the first real release** (throwaway tags, deleted
afterwards):

| Tag | Situation | Result |
|---|---|---|
| `v0.0.0-mismatch-test` (run `47378175197`) | tag doesn't match `manifest.json` 1.0.2 | failed at the tag check, publish skipped, no release |
| `v0.0.1` on a never-merged commit with manifest 0.0.1 (run `47378295001`) | version matches, but the code was never reviewed | failed: "points to a commit that is not on main", no release |

**Protections added in GitHub settings** (clicked by hand, read back through
the API):

- Tag ruleset **Protect release tags** on `refs/tags/v*`: tags can't be moved
  (`update`), deleted or force-pushed; empty bypass list. Moving tags is exactly
  how the Trivy actions were hijacked. The trade-off: a mistaken tag can't simply
  be removed without editing the ruleset first.
- **Immutable releases** enabled: once published, a release's files can't be
  replaced and its tag is locked.
- These weren't tested by trying to move or delete a real tag. The API shows
  them active, and testing them would risk the very release they protect.

**First release: v1.0.2** (run `47382974385`, 41 s: build 18 s, publish 16 s),
https://github.com/NicoBoutmy/mint/releases/tag/v1.0.2, marked immutable.

- `mint-1.0.2.zip`, 58,192 bytes, SHA-256
  `fdd04c1c8e2154afa4646edb40f7fbd2ddafbaf7d3b0260b8e1f6515f5a94283`.
- None of the shipped files (`manifest.json`, `src/`, `vendor/`, icons) changed
  between the 1.0.2 version commit (`990887a`) and the tagged commit, so this is
  the version already live in the store. Only CI, tests and notes changed.
- The downloaded zip passed its checksum, and its 16 files are byte-identical
  to a local build of the same source.

## Final step: one real change through the whole pipeline

**The change:** in reader view, links to other pages now open in a new tab, so
the article stays open. Footnotes, "back to top" and placeholder `#` links still
move within the reader; `mailto:` and other non-web links are unchanged. New
tabs get `rel="noopener noreferrer"`: the opened page can't control the
article's tab, and isn't told which page the reader came from. No new
permissions and no network requests, so the privacy documents didn't change.

**The path it took:**

1. [PR #17](https://github.com/NicoBoutmy/mint/pull/17): code plus 3 unit tests
   (20 in total). Two deliberate breakages (feature switched off; the
   same-page rule removed) were each caught by a test before the pull request
   was opened. Writing the tests also exposed a bug in the first version:
   placeholder `href="#"` links would have opened a copy of the article in a new
   tab. Fixed before review.
2. CI on the pull request: `Lint, test and package` 18 s, `Trivy` 24 s,
   end-to-end 65 s (runs `47386489627` and `47386489621`).
3. **Manual check of the CI-built zip** in a real Chrome, on a real website:
   links opened in a new tab. This step found one thing automation can't:
   on the tester's Mac, **Option+Shift+R** (MINT's suggested shortcut) was
   already taken by another extension. Chrome gives a shortcut to only one
   extension, so MINT had none. Each user can reassign it at
   `chrome://extensions/shortcuts`; changing MINT's default would only help new
   installs. Released as is.
4. [PR #18](https://github.com/NicoBoutmy/mint/pull/18) bumped the version to
   1.1.0 (a minor version: new behaviour, nothing broken). Checks: 10 s, 22 s and
   42 s.
5. Tag `v1.1.0` on the merge commit → release run `47398327207`, **51 s**
   (verify and build 27 s, publish 17 s).

**Result:** https://github.com/NicoBoutmy/mint/releases/tag/v1.1.0, marked
immutable. `mint-1.1.0.zip`, 58,586 bytes, 16 files, SHA-256
`12b226ad1fc625fa60b7bb3eeaa40992b7823272ce29a076a39b9dd0f49fecdf`. The
downloaded zip passed its checksum and its manifest says 1.1.0. Uploading to
the Chrome Web Store is manual.

## Summary

### The final pipeline

| Workflow | When | What it does | Blocks a merge? |
|---|---|---|---|
| `ci.yml` → **Lint, test and package** | every pull request, every push to `main` | install, lint, manifest and vendor checks, 20 unit tests, contrast check, build the zip and keep it as an artifact | **yes** |
| `ci.yml` → End-to-end (Playwright, Chromium) | same | loads the real extension in Chromium and opens the reader on a local page | no (optional) |
| `security.yml` → **Trivy (vulnerabilities, secrets, misconfig)** | pull requests, pushes to `main`, weekly | scan, self-test, upload to the Security tab, then block on fixable CRITICAL/HIGH vulnerabilities, CRITICAL/HIGH secrets and failed CRITICAL/HIGH misconfiguration checks | **yes** |
| `release.yml` | pushing a `v*` tag | check the tag matches the manifest and is on `main`, build, then publish a GitHub release with the zip and its checksum | n/a |

Around it, in GitHub settings: `main` accepts changes only through pull
requests with both required checks green, with no exceptions for the owner;
`v*` tags can't be moved or deleted; releases are immutable. Every action is
pinned to a commit, every workflow starts read-only, nothing uses secrets, and
the only write access (publishing a release) sits in a job that runs no
third-party code.

### Cold vs warm

| | Average | Range | Runs |
|---|---|---|---|
| No cache ("cold") | 29 s per run | 25–31 s | 3 |
| Cache restored ("warm") | 31 s per run | 25–34 s | 3 |

Caching didn't help: there are only a few MB of packages, restoring the cache
took as long as downloading them, and the same commit re-run varied by 9 s. The
cache stayed in because it's harmless and would pay off as dependencies grow.
The real time saving came from removing work: `--no-shell` cut the end-to-end
job from 86 s to an average of 41 s by not downloading a browser it couldn't use.

### What Trivy found

- **In this repository: nothing.** 0 vulnerabilities, 0 secrets and
  0 misconfigurations in every scan, across the 110 npm packages, most recently
  on run `47398108891`. The Security tab has 0 open alerts.
- **Its first "clean" result was hollow:** it had checked 0 packages, because it
  skips development dependencies by default and every package here is one.
  That's why every scan now includes a self-test that must catch a planted
  vulnerability and a planted fake token.
- **Blind spots:** the vendored `Readability.js` (no package metadata, so it was
  checked by hand in GitHub's advisory database) and GitHub Actions workflows
  (not a format Trivy's misconfiguration scanner knows).
- **On demand, it worked:** a deliberately vulnerable lodash produced 2 HIGH
  findings that blocked the merge, plus 2 medium findings that were reported but,
  as designed, didn't block.

### What failed, and why

Planned failures (proof that a safeguard works):

- A wrong test expectation → unit tests failed, no zip was built, merge refused
  (Phase 2c).
- `sanitize.js` dropped from the injected scripts → the end-to-end test failed
  while all unit tests passed (Phase 2d).
- Vulnerable lodash → Trivy gate failed, merge refused once the check was
  required (Phase 2e).
- A tag that didn't match the manifest, and a tag on an unmerged commit → no
  release (Phase 3).

Unplanned failures and surprises:

- **A failed check didn't block the merge** until it was made *required*: GitHub
  showed the pull request as UNSTABLE, a warning, not BLOCKED (Phase 2e). It's
  the reason the merge gate in Phase 2c exists.
- **Trivy scanned nothing** on its first run (dev dependencies skipped by
  default).
- **ESLint flagged intentional code** in the sanitizer: a false positive,
  switched off for that one file.
- **A shell difference:** `grep` behaved differently in the local shell than on
  the runner, which made a code change look docs-only during testing.
- **A path with spaces** broke the first end-to-end test locally.
- **Network outages** interrupted pushes and API calls a few times; retried.
- **The shortcut clash** on Mac, found only by trying the real extension by
  hand.

### Three things I learned

*(First draft by the agent, to be rewritten in my own words.)*

1. **A green check only means something if it can turn red.** Every safeguard
   here was broken on purpose before it was trusted, and that is how the hollow
   Trivy scan was caught. The same applies to tests, scanners and merge rules.
2. **Rules matter more than tools.** A failing check that isn't required is just
   a warning. Protection came from the settings around the pipeline: required
   checks, protected tags, immutable releases, minimal permissions and pinned
   actions.
3. **Measure before optimising.** Caching, the textbook speed-up, did nothing
   here; removing an unneeded download halved the slowest job. Several runs
   are needed to tell a real change from noise.
