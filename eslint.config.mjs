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

const UI_SOURCE_FILES = ["portal/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"];
const INLINE_SVG_SOURCES = [
  "packages/ui/src/icons.tsx",
  // Existing artwork, import illustrations, charts and progress bars.
  "portal/src/components/BrandMark.tsx",
  "portal/src/components/PullToRefresh.tsx",
  "portal/src/components/ImportPasswordsModal.tsx",
  "portal/src/components/UsageAnalyticsBoard.tsx",
  "portal/src/views/DataPrivacyView.tsx",
  "portal/src/views/UsageBillingView.tsx",
  "portal/src/views/WorkspaceView.tsx",
];

const UI_IDENTITY_RESTRICTED_SYNTAX = [
  {
    selector: "ImportSpecifier[imported.name='IdentityGlyph']",
    message: "Use OsIdentityIcon, BrowserIdentityIcon or VaultIdentityIcon with reported metadata.",
  },
  {
    selector: "JSXOpeningElement[name.name=/^(Os|Browser|Vault)IdentityIcon$/] > JSXAttribute[name.name=/^(className|style|width|height|fill|stroke|color)$/]",
    message: "Use the shared identity mark size and style its surrounding layout.",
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

/* Runtime-purity guardrails for shared pure packages (`packages/contracts`, `packages/policy`). */
const PURE_PACKAGE_RESTRICTED_IMPORTS = [
  "error",
  {
    paths: [
      {
        name: "bun",
        message: "Shared pure packages must not import Bun runtime modules.",
      },
      {
        name: "posthog-js",
        message: "Direct posthog-js imports are forbidden in shared pure packages.",
      },
      {
        name: "posthog-node",
        message: "Direct posthog-node imports are forbidden in shared pure packages.",
      },
      {
        name: "playwright",
        message: "Shared pure packages must not import Playwright.",
      },
      {
        name: "playwright-core",
        message: "Shared pure packages must not import Playwright.",
      },
      {
        name: "react",
        message: "Shared pure packages must not import React.",
      },
      {
        name: "react-dom",
        message: "Shared pure packages must not import React.",
      },
    ],
    patterns: [
      {
        group: ["bun:*", "node:*", "playwright*", "react*"],
        message: "Shared pure packages must stay runtime-free (no bun:*, node:*, playwright*, or react* imports).",
      },
    ],
  },
];

const PURE_PACKAGE_RESTRICTED_GLOBALS = [
  "error",
  { name: "window", message: "DOM global 'window' is forbidden in runtime-free shared packages." },
  { name: "document", message: "DOM global 'document' is forbidden in runtime-free shared packages." },
  { name: "navigator", message: "DOM global 'navigator' is forbidden in runtime-free shared packages." },
  { name: "HTMLElement", message: "DOM global 'HTMLElement' is forbidden in runtime-free shared packages." },
  { name: "localStorage", message: "DOM global 'localStorage' is forbidden in runtime-free shared packages." },
  { name: "sessionStorage", message: "DOM global 'sessionStorage' is forbidden in runtime-free shared packages." },
  { name: "process", message: "Node/Bun global 'process' is forbidden in runtime-free shared packages." },
  { name: "Buffer", message: "Node/Bun global 'Buffer' is forbidden in runtime-free shared packages." },
  { name: "Bun", message: "Bun global 'Bun' is forbidden in runtime-free shared packages." },
];

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "portal/node_modules/**",
      "packages/*/node_modules/**",
      "src/dashboard/app.js",
      "coverage/**",
      ".hanson-test-*/**",
      "**/.wrangler/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["packages/contracts/**/*.ts", "packages/policy/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.es2022,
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
      "no-restricted-imports": PURE_PACKAGE_RESTRICTED_IMPORTS,
      "no-restricted-globals": PURE_PACKAGE_RESTRICTED_GLOBALS,
      "no-restricted-syntax": ["error", ...TELEMETRY_RESTRICTED_SYNTAX],
      "prefer-const": "error",
    },
  },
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
    files: UI_SOURCE_FILES,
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
    files: UI_SOURCE_FILES,
    ignores: INLINE_SVG_SOURCES,
    plugins: {
      ui: {
        rules: {
          "no-inline-svg": {
            create(context) {
              return {
                JSXOpeningElement(node) {
                  if (node.name.name === "svg") {
                    context.report({
                      node,
                      message: "Use a shared icon component. Keep raw SVG in the icon registry or a dedicated illustration.",
                    });
                  }
                },
              };
            },
          },
        },
      },
    },
    rules: { "ui/no-inline-svg": "error" },
  },
  {
    files: UI_SOURCE_FILES,
    ignores: ["packages/ui/src/identity-icons.tsx"],
    rules: {
      "no-restricted-syntax": [
        ...UI_TOKEN_RESTRICTED_SYNTAX,
        ...TELEMETRY_RESTRICTED_SYNTAX,
        ...UI_IDENTITY_RESTRICTED_SYNTAX,
      ],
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
    files: [
      "portal/src/components/**/*.{ts,tsx}",
      "portal/src/views/**/*.{ts,tsx}",
      "packages/ui/src/components/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-syntax": [
        ...UI_TOKEN_RESTRICTED_SYNTAX,
        ...TELEMETRY_RESTRICTED_SYNTAX,
        ...UI_IDENTITY_RESTRICTED_SYNTAX,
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
