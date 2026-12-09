import globals from "globals";
import pluginJs from "@eslint/js";
import tseslint from "typescript-eslint";
import pluginReactConfig from "eslint-plugin-react/configs/recommended.js";
import pluginReactHooks from "eslint-plugin-react-hooks";
import pluginReact from "eslint-plugin-react";

// Browser globals switched off, for code that runs in Node only.
const noBrowserGlobals = Object.fromEntries(
  Object.keys(globals.browser)
    .filter((name) => !(name in globals.node))
    .map((name) => [name, "off"])
);

const nodeFiles = ["backend/**", "tests/**", "serverUtils/**"];

export default [
  { files: ["**/*.{js,mjs,cjs,ts,jsx,tsx}"] },
  { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
  { languageOptions: { globals: globals.browser } },
  pluginJs.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ...pluginReactConfig,
    plugins: {
      react: pluginReact,
      "react-hooks": pluginReactHooks,
    },
    rules: {
      "react/react-in-jsx-scope": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },

  // Backend, tests and server utilities (npm run lint:backend). These
  // blocks match no file under src/, so `npm run lint` is unaffected.
  {
    files: nodeFiles,
    languageOptions: {
      globals: { ...noBrowserGlobals, ...globals.node },
    },
    settings: { react: { version: "19" } },
    rules: {
      // Visible, but not blocking: the backend has many `any`s today.
      "@typescript-eslint/no-explicit-any": "warn",
      "no-throw-literal": "error",
      "no-return-await": "off",
      eqeqeq: ["error", "smart"],
      // `const crypto = require("crypto")` is the normal Node pattern even
      // though recent Node versions also expose a global `crypto`.
      "no-redeclare": ["error", { builtinGlobals: false }],
    },
  },
  {
    // CommonJS JavaScript (tests, server utilities, backend .js files).
    files: ["backend/**/*.js", "tests/**/*.js", "serverUtils/**/*.js"],
    languageOptions: { sourceType: "commonjs" },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    files: ["tests/**/*.js"],
    languageOptions: { globals: globals.jest },
  },
  {
    // The server talks to PostgreSQL only. The MongoDB driver is kept for
    // the one-time import of 4.x data (backend/import) and must not be
    // loaded by anything else in the backend.
    files: ["backend/**"],
    ignores: ["backend/import/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "mongodb", message: "Only backend/import may use the MongoDB driver." }] },
      ],
    },
  },
];
