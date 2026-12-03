// Validates manifest.json against the rules this extension promises:
// Manifest V3, a well-formed version, only the three permissions named in
// the privacy policy, no host permissions or content scripts, and every
// file the manifest (or the service worker's injection list) points to
// actually exists. Exits non-zero with one line per problem.
import { readFileSync, existsSync } from "node:fs";

const ALLOWED_PERMISSIONS = ["activeTab", "scripting", "storage"];
const errors = [];
const fail = (msg) => errors.push(msg);

let m;
try {
  m = JSON.parse(readFileSync("manifest.json", "utf8"));
} catch (e) {
  console.error(`manifest.json is not valid JSON: ${e.message}`);
  process.exit(1);
}

if (m.manifest_version !== 3) fail(`manifest_version must be 3, got ${m.manifest_version}`);
for (const key of ["name", "version", "description"]) {
  if (typeof m[key] !== "string" || !m[key]) fail(`missing required string field "${key}"`);
}
// Chrome: one to four dot-separated integers, each 0-65535, no leading zeros.
if (!/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(m.version || "")) {
  fail(`version "${m.version}" is not a valid Chrome extension version`);
}
if ((m.description || "").length > 132) fail("description is longer than 132 characters (Web Store limit)");

const perms = m.permissions || [];
for (const p of perms) if (!ALLOWED_PERMISSIONS.includes(p)) fail(`unexpected permission "${p}" (privacy policy allows ${ALLOWED_PERMISSIONS.join(", ")})`);
for (const key of ["host_permissions", "optional_host_permissions", "content_scripts", "web_accessible_resources"]) {
  if (m[key] && m[key].length) fail(`"${key}" is not allowed (no host access is part of the privacy promise)`);
}
if (m.background && m.background.scripts) fail('MV3 uses "background.service_worker", not "background.scripts"');
if (m.browser_action || m.page_action) fail('MV3 uses "action", not browser_action/page_action');

// Every file the manifest refers to must exist.
const files = [
  m.background?.service_worker,
  m.options_ui?.page,
  ...Object.values(m.icons || {}),
  ...Object.values(m.action?.default_icon || {}),
].filter(Boolean);

// The files background.js injects into the page are listed in READER_FILES.
const bg = m.background?.service_worker && existsSync(m.background.service_worker)
  ? readFileSync(m.background.service_worker, "utf8")
  : "";
const list = bg.match(/READER_FILES\s*=\s*\[([\s\S]*?)\]/);
if (!list) fail("could not find READER_FILES in the service worker");
else files.push(...[...list[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));

for (const f of new Set(files)) if (!existsSync(f)) fail(`referenced file does not exist: ${f}`);

if (errors.length) {
  for (const e of errors) console.error(`manifest: ${e}`);
  process.exit(1);
}
console.log(`manifest.json OK (MV3, version ${m.version}, ${new Set(files).size} referenced files present)`);
