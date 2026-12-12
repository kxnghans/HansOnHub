#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cliEntry = path.resolve(__dirname, "..", "dist", "cli.js");

if (!fs.existsSync(cliEntry)) {
  process.stderr.write(
    "HansOnHub CLI bundle is missing (dist/cli.js). Reinstall @hansonhub/cli or run `bun run build`.\n"
  );
  process.exit(1);
}

/**
 * Quote and escape a single argument for `cmd.exe /d /s /c` so spaces and shell metacharacters
 * (`&`, `|`, `<`, `>`, `^`, `%`, `!`, `"`) are passed literally without command injection.
 */
function quoteCmdArg(arg) {
  const str = String(arg);
  const escaped = str
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, "$1$1")
    .replace(/%/g, "%%")
    .replace(/!/g, "^!");
  return `"${escaped}"`;
}

/**
 * Resolve the Bun binary from PATH, npm-installed Bun shims (Windows `bun.cmd` -> `bun.exe`),
 * or standard `~/.bun/bin` install locations so `npx @hansonhub/cli` works across Windows, macOS,
 * and Linux without ever invoking Node's unsafe `shell: true` argument concatenation.
 */
function resolveBunCandidates() {
  const candidates = [];
  const seen = new Set();
  const add = (command, isCmdShim = false) => {
    const key = `${isCmdShim ? "cmd:" : "bin:"}${command}`;
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push({ command, isCmdShim });
    }
  };

  if (process.platform === "win32") {
    const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
    for (const dir of pathDirs) {
      const exePath = path.join(dir, "bun.exe");
      if (fs.existsSync(exePath)) {
        add(exePath, false);
      }
      const npmBunExe = path.join(dir, "node_modules", "bun", "bin", "bun.exe");
      if (fs.existsSync(npmBunExe)) {
        add(npmBunExe, false);
      }
    }

    const homeDir = os.homedir();
    if (homeDir) {
      const defaultBun = path.join(homeDir, ".bun", "bin", "bun.exe");
      if (fs.existsSync(defaultBun)) {
        add(defaultBun, false);
      }
    }

    if (process.env.APPDATA) {
      const appDataBun = path.join(
        process.env.APPDATA,
        "npm",
        "node_modules",
        "bun",
        "bin",
        "bun.exe"
      );
      if (fs.existsSync(appDataBun)) {
        add(appDataBun, false);
      }
    }

    // Final Windows fallback for custom bun.cmd shims (executed via ComSpec with verbatim quoting).
    for (const dir of pathDirs) {
      const cmdPath = path.join(dir, "bun.cmd");
      if (fs.existsSync(cmdPath)) {
        add(cmdPath, true);
      }
    }

    add("bun.exe", false);
  } else {
    add("bun", false);
    const homeDir = os.homedir();
    if (homeDir) {
      const defaultBun = path.join(homeDir, ".bun", "bin", "bun");
      if (fs.existsSync(defaultBun)) {
        add(defaultBun, false);
      }
    }
  }

  return candidates;
}

const args = [cliEntry, ...process.argv.slice(2)];
let lastResult = null;

for (const candidate of resolveBunCandidates()) {
  const result = candidate.isCmdShim
    ? spawnSync(
        process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", `"${[candidate.command, ...args].map(quoteCmdArg).join(" ")}"`],
        { stdio: "inherit", shell: false, windowsVerbatimArguments: true }
      )
    : spawnSync(candidate.command, args, {
        stdio: "inherit",
        shell: false,
      });

  if (!result.error || result.error.code !== "ENOENT") {
    lastResult = result;
    break;
  }
  lastResult = result;
}

if (lastResult && lastResult.error) {
  if (lastResult.error.code === "ENOENT") {
    process.stderr.write(
      [
        "HansOnHub CLI requires the Bun runtime (>=1.2.0).",
        "Install Bun: https://bun.sh/docs/installation",
        "Or download a standalone binary (no Bun required) from:",
        "  https://github.com/kxnghans/HansOnHub/releases",
        "",
      ].join("\n")
    );
    process.exit(1);
  }
  process.stderr.write(`Failed to launch HansOnHub CLI: ${lastResult.error.message}\n`);
  process.exit(1);
}

if (lastResult && lastResult.signal) {
  process.kill(process.pid, lastResult.signal);
}

process.exit(lastResult && typeof lastResult.status === "number" ? lastResult.status : 1);
