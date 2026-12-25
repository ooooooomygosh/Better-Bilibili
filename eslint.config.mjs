// Correctness rules only: an undefined name in a content script is a runtime crash that
// `node --check` cannot see (2.8.0 shipped one in page-hook.js).
import globals from "globals";

export default [
  {
    files: ["extension/src/**/*.js", "extension/ui/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        ...globals.serviceworker,
        module: "readonly",
        require: "readonly"
      }
    },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: {
      "no-undef": "error",
      "no-dupe-keys": "error",
      "no-dupe-args": "error",
      "no-unreachable": "error",
      "no-const-assign": "error",
      "no-func-assign": "error",
      "no-import-assign": "error",
      "no-self-assign": "error",
      "no-unsafe-negation": "error",
      "valid-typeof": "error"
    }
  },
  // Its base64 reader falls back to Node's Buffer where there is no atob; a browser never gets there.
  {files: ["extension/src/vendor-webxtract.js"], languageOptions: {globals: {Buffer: "readonly"}}}
];
