import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

/* Global UI token and asset discipline rules (enforced across site, 3D scene, and local dashboard). */
const UI_TOKEN_RESTRICTED_SYNTAX = [
  "error",
  {
    selector: "Literal[value=/^#([0-9A-Fa-f]{3}){1,2}([0-9A-Fa-f]{2})?$/]",
    message:
      "Raw hex colors are forbidden in UI code. Reference design tokens in site/css/tokens.css or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/rgba?\\(/i]",
    message:
      "Raw rgb()/rgba() colors are forbidden in UI code. Use semantic tokens from site/css/tokens.css or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/hsla?\\(/i]",
    message:
      "Raw hsl()/hsla() colors are forbidden in UI code. Use semantic tokens from site/css/tokens.css or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/^(red|blue|green|yellow|black|white|transparent)$/i]",
    message:
      "Named color literals are forbidden in UI code. Use semantic tokens from site/css/tokens.css or an exempted tokens/theme module.",
  },
  {
    selector: "Literal[value=/^https?:\\/\\/.*\\.(png|jpe?g|webp|svg|ico)(\\?.*)?$/i]",
    message:
      "Hardcoded remote image/icon URLs are forbidden outside site/js/assets.js or site/js/icons.js.",
  },
];

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "coverage/**",
      ".hanson-test-*/**",
      "site/js/vendor/**",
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
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.es2022,
      },
    },
    rules: {
      "prefer-const": "error",
    },
  },
  {
    files: ["src/dashboard/**/*.js", "site/**/*.js"],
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
    files: ["site/js/**/*.js", "src/site-3d/**/*.ts", "src/dashboard/**/*.js"],
    rules: {
      "no-restricted-syntax": UI_TOKEN_RESTRICTED_SYNTAX,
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
      "no-restricted-syntax": "off",
    },
  }
);
