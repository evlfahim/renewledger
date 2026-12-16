import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      eqeqeq: ["error", "always"],
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  {
    // Node scripts run outside the bundler: they may use process/console.
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly" },
    },
  },
  {
    // The MV3 extension: chrome.* globals are available in the popup and the
    // service worker.
    files: ["src/ext/**/*.ts", "src/ext/**/*.tsx"],
    languageOptions: {
      globals: { chrome: "readonly" },
    },
  },
  {
    // The core/UI boundary: src/core is DOM-free and adapter-agnostic.
    // It may not reference browser globals nor import the UI or store layers.
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "document",
          message: "Core is DOM-free: receive a document via an adapter instead.",
        },
        {
          name: "window",
          message: "Core is DOM-free: receive browser state via an adapter instead.",
        },
        {
          name: "navigator",
          message: "Core is DOM-free: receive browser state via an adapter instead.",
        },
        {
          name: "localStorage",
          message: "Core is DOM-free: use a LedgerStore instead.",
        },
        {
          name: "sessionStorage",
          message: "Core is DOM-free: use a LedgerStore instead.",
        },
        {
          name: "fetch",
          message: "Core is DOM-free: receive a MailClient/transport instead.",
        },
        {
          name: "XMLHttpRequest",
          message: "Core is DOM-free: receive a MailClient/transport instead.",
        },
        {
          name: "alert",
          message: "Core is DOM-free: render via the consumer instead.",
        },
        {
          name: "confirm",
          message: "Core is DOM-free: render via the consumer instead.",
        },
        {
          name: "prompt",
          message: "Core is DOM-free: render via the consumer instead.",
        },
        {
          name: "location",
          message: "Core is DOM-free: receive the URL via an adapter instead.",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["../ui", "../ui/*"],
              message: "Core must not import the UI layer (core is the dependency, not the dependent).",
            },
            {
              group: ["../store", "../store/*"],
              message: "Core must not import the store layer: consumers inject a LedgerStore.",
            },
          ],
        },
      ],
    },
  },
);