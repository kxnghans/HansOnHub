import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

/* Global UI token and asset discipline rules (enforced on the local Guest Console). */
const UI_TOKEN_RESTRICTED_SYNTAX = [
  "error",
  {
    selector: "Literal[value=/^#([0-9A-Fa-f]{3}){1,2}([0-9A-Fa-f]{2})?$/]",
    message:
      "Raw hex colors are forbidden in UI code. Reference semantic CSS tokens or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/rgba?\\(/i]",
    message:
      "Raw rgb()/rgba() colors are forbidden in UI code. Use semantic CSS tokens or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/hsla?\\(/i]",
    message:
      "Raw hsl()/hsla() colors are forbidden in UI code. Use semantic CSS tokens or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/^(red|blue|green|yellow|black|white|transparent)$/i]",
    message:
      "Named color literals are forbidden in UI code. Use semantic CSS tokens or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/^https?:\\/\\/.*\\.(png|jpe?g|webp|svg|ico)(\\?.*)?$/i]",
    message:
      "Hardcoded remote image/icon URLs are forbidden in UI code.",
  },
];

/* Single-file global telemetry guardrails banning direct PostHog calls outside src/contracts/telemetry.ts. */
const TELEMETRY_RESTRICTED_IMPORTS = [
  "error",
  {
    paths: [
      {
        name: "posthog-js",
        message: "Direct posthog-js imports are forbidden. Use src/contracts/telemetry.ts instead.",
      },
      {
        name: "posthog-node",
        message: "Direct posthog-node imports are forbidden. Use src/contracts/telemetry.ts instead.",
      },
    ],
  },
];

const TELEMETRY_RESTRICTED_SYNTAX = [
  {
    selector: "MemberExpression[object.name='posthog'][property.name=/^(capture|identify|startSessionRecording)$/]",
    message: "Raw posthog.* calls are forbidden outside src/contracts/telemetry.ts.",
  },
  {
    selector: "Literal[value=/posthog\\.com/i]",
    message: "Direct posthog.com URLs are forbidden outside src/contracts/telemetry.ts.",
  },
];

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "portal/node_modules/**",
      "src/dashboard/app.js",
      "coverage/**",
      ".hanson-test-*/**",
      "**/.wrangler/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.es2022,
        Bun: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "no-console": "off",
      "prefer-const": "error",
    },
  },
  {
    files: ["bin/**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: {
        ...globals.node,
        ...globals.es2022,
      },
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
      "prefer-const": "error",
    },
  },
  {
    files: ["portal/src/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.es2022,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "no-restricted-imports": TELEMETRY_RESTRICTED_IMPORTS,
      "no-restricted-syntax": [...UI_TOKEN_RESTRICTED_SYNTAX, ...TELEMETRY_RESTRICTED_SYNTAX],
    },
  },
  {
    files: ["src/dashboard/**/*.js"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.es2022,
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "prefer-const": "error",
    },
  },
  {
    files: ["src/**/*.ts", "relay/src/**/*.ts"],
    ignores: ["src/contracts/telemetry.ts"],
    rules: {
      "no-restricted-imports": TELEMETRY_RESTRICTED_IMPORTS,
      "no-restricted-syntax": ["error", ...TELEMETRY_RESTRICTED_SYNTAX],
    },
  },
  {
    files: ["portal/src/components/**/*.{ts,tsx}", "portal/src/views/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        ...UI_TOKEN_RESTRICTED_SYNTAX,
        ...TELEMETRY_RESTRICTED_SYNTAX,
        {
          selector: "Literal[value=/127\\.0\\.0\\.1/]",
          message: "Use 'localhost' instead of raw '127.0.0.1' in user-facing Portal UI copy.",
        },
        {
          selector: "JSXText[value=/127\\.0\\.0\\.1/]",
          message: "Use 'localhost' instead of raw '127.0.0.1' in user-facing Portal UI copy.",
        },
        {
          selector: "TemplateElement[value.raw=/127\\.0\\.0\\.1/]",
          message: "Use 'localhost' instead of raw '127.0.0.1' in user-facing Portal UI copy.",
        },
      ],
    },
  },
  {
    files: ["src/dashboard/**/*.js"],
    rules: {
      "no-restricted-imports": TELEMETRY_RESTRICTED_IMPORTS,
      "no-restricted-syntax": [...UI_TOKEN_RESTRICTED_SYNTAX, ...TELEMETRY_RESTRICTED_SYNTAX],
    },
  },
  {
    files: [
      "**/tokens*.{js,mjs,cjs,ts,tsx}",
      "**/theme*.{js,mjs,cjs,ts,tsx}",
      "**/icons*.{js,mjs,cjs,ts,tsx}",
      "**/assets*.{js,mjs,cjs,ts,tsx}",
    ],
    rules: {
      "no-restricted-syntax": ["error", ...TELEMETRY_RESTRICTED_SYNTAX],
    },
  }
);
