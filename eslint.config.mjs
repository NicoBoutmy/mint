// ESLint flat config. Lints our own code only: the vendored Readability.js
// is third-party and must stay byte-for-byte unmodified.
import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["vendor/**", "dist/**", "node_modules/**"] },
  js.configs.recommended,
  {
    // Extension code: classic scripts injected into pages or run as the
    // service worker, so browser globals plus the chrome.* API.
    files: ["src/**/*.js", "test/shim.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: {
        ...globals.browser,
        ...globals.serviceworker,
        chrome: "readonly",
        Readability: "readonly",
      },
    },
    rules: {
      // `catch (_)` and similar deliberate placeholders.
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
  {
    // The sanitizer strips control characters on purpose, so that URLs like
    // "java\u0000script:" can't slip past the javascript: check.
    files: ["src/reader/sanitize.js"],
    rules: { "no-control-regex": "off" },
  },
  {
    // Node tooling and tests.
    files: ["**/*.mjs"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  {
    // The e2e test passes functions to the browser (service worker and
    // page), so they use browser and extension globals.
    files: ["test/e2e/**/*.mjs"],
    languageOptions: {
      globals: { ...globals.browser, chrome: "readonly", READER_FILES: "readonly" },
    },
  },
];
