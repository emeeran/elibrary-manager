// ESLint flat config for eLibrary Manager frontend.
// The codebase is vanilla ES2015+ (browser globals), served as plain <script>
// tags today and migrating to ES modules + esbuild. This config enforces
// modern, safe patterns without forcing a framework rewrite.
import globals from "globals";

import js from "@eslint/js";

export default [
  js.configs.recommended,
  {
    files: ["static/js/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script", // current monoliths are classic scripts, not modules yet
      globals: {
        ...globals.browser,
        // App-level globals exposed by the existing monoliths.
        LibraryApp: "readonly",
        TTSEngine: "readonly",
      },
    },
    rules: {
      // Encourage modern syntax (aligned with project's "favor modern" rule).
      "prefer-const": "error",
      "no-var": "error",
      "prefer-arrow-callback": "warn",
      "prefer-template": "warn",
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-constant-binary-expression": "error",
      eqeqeq: ["error", "smart"],
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  {
    // lib/ helpers are classic scripts (no bundler yet) exposing globals, so
    // they lint in script mode like the rest of the codebase. They migrate to
    // ES modules together with the reader at phase 6 (esbuild).
    files: ["static/js/lib/**/*.js"],
    languageOptions: {
      sourceType: "script",
      ecmaVersion: 2022,
      globals: { ...globals.browser },
    },
    rules: {
      "no-console": ["warn", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "smart"],
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  {
    // Library and TTS modules are classic-script splits of the old monoliths.
    // The shared state lives as top-level `let` bindings that sibling files
    // reassign, which per-file linting cannot see — so prefer-const produces
    // false positives on those bindings.
    files: ["static/js/library/**/*.js", "static/js/tts/**/*.js", "static/js/audiobooks/**/*.js"],
    rules: {
      "prefer-const": "off",
    },
  },
  {
    // Reader, library and TTS modules are classic-script splits: they share
    // one global scope by design (functions in one file are called from
    // siblings, from inline onclick handlers, and — for the TTS — through
    // the explicit window.* exports in tts/init.js), so no-undef cannot work
    // until phase 6 converts them to ES modules with real imports.
    // opds.js follows the same pattern against the library modules' globals
    // (escapeHtml, loadBooks, openModal).
    files: [
      "static/js/reader/**/*.js",
      "static/js/library/**/*.js",
      "static/js/tts/**/*.js",
      "static/js/audiobooks/**/*.js",
      "static/js/opds.js",
    ],
    rules: {
      "no-undef": "off",
    },
  },
  {
    ignores: ["static/js/**/*.min.js", "node_modules/", "dist/"],
  },
];
