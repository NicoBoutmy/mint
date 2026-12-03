// Checks that vendor/Readability.js is byte-for-byte the file recorded in
// vendor/README.md, i.e. nobody has edited the vendored library.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const readme = readFileSync("vendor/README.md", "utf8");
const expected = readme.match(/SHA-256 of `Readability\.js`: `([0-9a-f]{64})`/)?.[1];
if (!expected) {
  console.error("vendor/README.md: could not find the recorded SHA-256 of Readability.js");
  process.exit(1);
}
const actual = createHash("sha256").update(readFileSync("vendor/Readability.js")).digest("hex");
if (actual !== expected) {
  console.error(`vendor/Readability.js has been modified:\n  expected ${expected}\n  actual   ${actual}`);
  process.exit(1);
}
console.log(`vendor/Readability.js OK (sha256 ${actual.slice(0, 12)}…)`);
