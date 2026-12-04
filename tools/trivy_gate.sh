#!/bin/bash
# CI gate for Trivy results: fails (exit 1) on findings worth blocking a
# merge for, prints them, and passes otherwise. Everything else Trivy finds
# is still uploaded to the Security tab; it just doesn't block.
#
# Blocks on:
#   - vulnerabilities rated CRITICAL or HIGH that have a fixed version
#     (blocking on ones nobody can fix yet would block every pull request
#     until upstream ships a fix);
#   - secrets rated CRITICAL or HIGH (the fix is always available: remove
#     the secret and rotate it);
#   - misconfigurations rated CRITICAL or HIGH that failed their check.
#
# Usage: tools/trivy_gate.sh trivy-results.json
set -euo pipefail
results="${1:?usage: trivy_gate.sh trivy-results.json}"

blocking=$(jq -r '
  def bad: .Severity == "CRITICAL" or .Severity == "HIGH";
  [ .Results[]? as $r |
    ( $r.Vulnerabilities[]? | select(bad and ((.FixedVersion // "") != ""))
      | "vulnerability \(.VulnerabilityID) (\(.Severity)) in \(.PkgName) \(.InstalledVersion), fixed in \(.FixedVersion) [\($r.Target)]" ),
    ( $r.Secrets[]? | select(bad)
      | "secret \(.RuleID) (\(.Severity)) in \($r.Target) line \(.StartLine)" ),
    ( $r.Misconfigurations[]? | select(bad and .Status == "FAIL")
      | "misconfiguration \(.ID) (\(.Severity)) in \($r.Target): \(.Title)" )
  ] | .[]' "$results")

if [ -n "$blocking" ]; then
  count=$(printf '%s\n' "$blocking" | wc -l | tr -d ' ')
  echo "::error::Trivy found $count blocking finding(s):"
  printf '%s\n' "$blocking" | sed 's/^/  - /'
  exit 1
fi
echo "No blocking findings (CRITICAL/HIGH with a fix, secrets, failed misconfig checks)."
