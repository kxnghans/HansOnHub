#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PLATFORM_PACKAGE_MAP = {
  "darwin-arm64": { pkg: "@hansonhub/cli-darwin-arm64", bin: "hansonhub" },
  "darwin-x64": { pkg: "@hansonhub/cli-darwin-x64", bin: "hansonhub" },
  "linux-x64-glibc": { pkg: "@hansonhub/cli-linux-x64", bin: "hansonhub" },
  "linux-x64-musl": { pkg: "@hansonhub/cli-linux-x64-musl", bin: "hansonhub" },
  "linux-arm64-glibc": { pkg: "@hansonhub/cli-linux-arm64", bin: "hansonhub" },
  "linux-arm64-musl": { pkg: "@hansonhub/cli-linux-arm64-musl", bin: "hansonhub" },
  "win32-x64": { pkg: "@hansonhub/cli-win32-x64", bin: "hansonhub.exe" },
};

/**
 * Detect whether the current Linux runtime uses musl libc (Alpine, etc.).
 * Safe with zero external dependencies and never throws when `process.report` is disabled.
 */
function detectLinuxMusl(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== "linux") {
    return false;
  }

  const arch = options.arch || process.arch;
  const existsSync = options.existsSync || fs.existsSync;

  try {
    const report =
      options.report !== undefined
        ? options.report
        : typeof process.report?.getReport === "function"
          ? process.report.getReport()
          : null;
    const header = report && report.header;
    if (header) {
      if (typeof header.glibcVersionRuntime === "string" && header.glibcVersionRuntime.length > 0) {
        return false;
      }
      if ("glibcVersionRuntime" in header && !header.glibcVersionRuntime) {
        return true;
      }
    }
  } catch {
    // Fall through to dynamic loader inspection.
  }

  const muslLoaders =
    arch === "arm64"
      ? ["/lib/ld-musl-aarch64.so.1"]
      : ["/lib/ld-musl-x86_64.so.1"];
  for (const loader of muslLoaders) {
    if (existsSync(loader)) {
      return true;
    }
  }

  return false;
}

/**
 * Resolve the platform-specific optionalDependency package name and binary filename.
 */
function getPlatformPackageSpec(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  let key;
  if (platform === "linux") {
    const isMusl = options.isMusl !== undefined ? options.isMusl : detectLinuxMusl(options);
    key = `linux-${arch}-${isMusl ? "musl" : "glibc"}`;
  } else {
    key = `${platform}-${arch}`;
  }
  return PLATFORM_PACKAGE_MAP[key] || null;
}

/**
 * Resolve the HansOnHub home directory for cached standalone binaries (`~/.hansonhub/bin/`).
 */
function resolveHansonHome(env = process.env, homeDir = os.homedir()) {
  if (env.HANSONHUB_HOME && env.HANSONHUB_HOME.trim()) {
    return path.resolve(env.HANSONHUB_HOME.trim());
  }
  return path.join(homeDir, ".hansonhub");
}

/**
 * Resolve the prebuilt native binary from:
 *   1. npm `optionalDependencies` (`@hansonhub/cli-<platform>-<arch>[-musl]`)
 *   2. cached verified binary under `~/.hansonhub/bin/`
 * Returns `{ source, path }` or `null`.
 */
function resolveNativeBinary(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const isMusl = options.isMusl !== undefined ? options.isMusl : detectLinuxMusl({ platform, arch });
  const existsSync = options.existsSync || fs.existsSync;
  const resolveModule = options.resolveModule || ((id) => require.resolve(id));
  const env = options.env || process.env;
  const homeDir = options.homeDir !== undefined ? options.homeDir : os.homedir();

  const spec = getPlatformPackageSpec({ platform, arch, isMusl });
  if (spec) {
    try {
      const pkgJsonPath = resolveModule(`${spec.pkg}/package.json`);
      const binPath = path.join(path.dirname(pkgJsonPath), "bin", spec.bin);
      if (existsSync(binPath)) {
        return { source: "optional_dependency", packageName: spec.pkg, path: binPath };
      }
    } catch {
      // Optional dependency missing (e.g. `--omit=optional` or local source checkout).
    }
  }

  const binName = platform === "win32" ? "hansonhub.exe" : "hansonhub";
  if (homeDir || env.HANSONHUB_HOME) {
    const cachedBin = path.join(resolveHansonHome(env, homeDir), "bin", binName);
    if (existsSync(cachedBin)) {
      return { source: "cached_bin", packageName: null, path: cachedBin };
    }
  }

  return null;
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
 * or standard `~/.bun/bin` install locations for dev/source fallback.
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

function exitWithResult(result) {
  if (result && result.error) {
    process.stderr.write(`Failed to launch HansOnHub CLI: ${result.error.message}\n`);
    process.exit(1);
  }
  if (result && result.signal) {
    process.kill(process.pid, result.signal);
  }
  process.exit(result && typeof result.status === "number" ? result.status : 1);
}

function formatMissingBinaryMessage(spec) {
  const expectedPkg = spec ? spec.pkg : `@hansonhub/cli-${process.platform}-${process.arch}`;
  return [
    `HansOnHub native binary (${expectedPkg}) was not found.`,
    "If you installed with --omit=optional, reinstall without --omit=optional, or install directly:",
    "  Homebrew: brew install kxnghans/tap/hansonhub",
    "  Releases: https://github.com/kxnghans/HansOnHub/releases",
    "",
  ].join("\n");
}

function main() {
  const cliArgs = process.argv.slice(2);

  // 1. Prefer prebuilt native platform binary (optionalDependencies) or cached ~/.hansonhub/bin binary.
  //    Zero Bun prerequisite for end users.
  const native = resolveNativeBinary();
  if (native) {
    const result = spawnSync(native.path, cliArgs, {
      stdio: "inherit",
      shell: false,
    });
    exitWithResult(result);
    return;
  }

  // 2. Fallback to Bun + dist/cli.js ONLY when both dist/cli.js and Bun are available locally.
  const cliEntry = path.resolve(__dirname, "..", "dist", "cli.js");
  if (fs.existsSync(cliEntry)) {
    const args = [cliEntry, ...cliArgs];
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

    if (lastResult && (!lastResult.error || lastResult.error.code !== "ENOENT")) {
      exitWithResult(lastResult);
      return;
    }
  }

  // 3. Actionable 1-line install instructions when neither native binary nor Bun fallback is available.
  process.stderr.write(formatMissingBinaryMessage(getPlatformPackageSpec()));
  process.exit(1);
}

module.exports = {
  PLATFORM_PACKAGE_MAP,
  detectLinuxMusl,
  formatMissingBinaryMessage,
  getPlatformPackageSpec,
  resolveHansonHome,
  resolveNativeBinary,
};

if (require.main === module) {
  main();
}
