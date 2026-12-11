#!/usr/bin/env node
/*
 * Audits all CSS files under site/ (excluding site/css/tokens.css) to guarantee
 * 100% of color values come from semantic CSS custom properties in tokens.css.
 * Exits with code 1 if any raw hex, rgb/rgba, or hsl/hsla color literal is found.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const SITE_DIR = path.resolve(process.cwd(), "site");
const EXEMPT_RELATIVE_PATH = path.normalize("css/tokens.css");
const RAW_COLOR_PATTERN =
  /(#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\()/g;

/* Recursively collect every .css file inside a directory. */
async function collectCssFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectCssFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith(".css")) {
      files.push(fullPath);
    }
  }
  return files;
}

/* Replace CSS block comments with equal-newline whitespace so line numbers remain exact. */
function stripCssCommentsPreservingLines(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, " ")
  );
}

/* Scan a single CSS file for raw hex, rgb/rgba, and hsl/hsla literals. */
async function auditFile(filePath) {
  const relPath = path.normalize(path.relative(SITE_DIR, filePath));
  if (relPath === EXEMPT_RELATIVE_PATH) {
    return [];
  }

  const rawSource = await readFile(filePath, "utf8");
  const stripped = stripCssCommentsPreservingLines(rawSource);
  const lines = stripped.split(/\r?\n/);
  const violations = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    RAW_COLOR_PATTERN.lastIndex = 0;
    let match = RAW_COLOR_PATTERN.exec(line);
    while (match !== null) {
      violations.push({
        file: path.join("site", relPath).replace(/\\/g, "/"),
        line: i + 1,
        token: match[0],
        snippet: line.trim(),
      });
      match = RAW_COLOR_PATTERN.exec(line);
    }
  }

  return violations;
}

async function main() {
  const cssFiles = await collectCssFiles(SITE_DIR);
  const allViolations = [];

  for (const filePath of cssFiles) {
    allViolations.push(...(await auditFile(filePath)));
  }

  if (allViolations.length > 0) {
    console.error(
      `[check-css-tokens] Found ${allViolations.length} raw color literal(s) outside site/css/tokens.css:`
    );
    for (const v of allViolations) {
      console.error(`  ${v.file}:${v.line} -> ${v.token}  (${v.snippet})`);
    }
    process.exit(1);
  }

  console.log(
    `[check-css-tokens] Passed (${cssFiles.length} CSS files checked; zero raw colors outside site/css/tokens.css).`
  );
}

main().catch((error) => {
  console.error("[check-css-tokens] Unexpected failure:", error);
  process.exit(1);
});
