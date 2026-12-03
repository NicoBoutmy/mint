#!/bin/bash
# CI helper: decides whether a run needs the full set of checks.
# Writes code=true or code=false to $GITHUB_OUTPUT.
#
# Main is always fully checked. Pull requests skip the expensive steps when
# every changed file is a top-level Markdown document (README.md,
# CI-NOTES.md...). Not vendor/README.md: it holds the Readability hash that
# the validate step checks. Needs a checkout with fetch-depth 2: on pull
# requests HEAD is GitHub's test merge into main, so HEAD^1..HEAD is exactly
# what the pull request changes.
set -euo pipefail
if [ "${EVENT:-}" != "pull_request" ]; then
  echo "code=true" >> "$GITHUB_OUTPUT"; echo "Push to main: full run."; exit 0
fi
changed=$(git diff --name-only HEAD^1 HEAD)
echo "Files changed by this pull request:"; echo "$changed" | sed 's/^/  /'
if echo "$changed" | grep -qvE '^[^/]+\.md$'; then
  echo "code=true" >> "$GITHUB_OUTPUT"; echo "Code changed: full run."
else
  echo "code=false" >> "$GITHUB_OUTPUT"; echo "Docs only: skipping the expensive steps."
fi
