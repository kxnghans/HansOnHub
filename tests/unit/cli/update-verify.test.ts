import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  atomicReplaceBinary,
  checkDaemonIdleForUpdate,
  checkForUpdates,
  detectInstallSource,
  getUpgradeCommandForSource,
  parseSha256Sums,
  performUpdate,
  verifyReleaseSignature,
  verifySignedArtifact,
} from "../../../src/cli/update.ts";
import {
  PLATFORM_BINARY_TARGETS,
  packagePlatformBins,
} from "../../../scripts/package-platform-bins.ts";

const require = createRequire(import.meta.url);
const launcher = require("../../../bin/hansonhub.cjs") as {
  PLATFORM_PACKAGE_MAP: Record<string, { pkg: string; bin: string }>;
  detectLinuxMusl: (opts?: Record<string, unknown>) => boolean;
  formatMissingBinaryMessage: (spec: { pkg: string; bin: string } | null) => string;
  getPlatformPackageSpec: (opts?: Record<string, unknown>) => { pkg: string; bin: string } | null;
  resolveNativeBinary: (opts?: Record<string, unknown>) => {
    source: string;
    packageName: string | null;
    path: string;
  } | null;
};

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function generateEd25519KeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKey,
  };
}

function createSignedBundle(assetName: string, binaryBytes: Buffer) {
  const { publicKeyPem, privateKey } = generateEd25519KeyPair();
  const sha256 = crypto.createHash("sha256").update(binaryBytes).digest("hex");
  const sumsBytes = Buffer.from(`${sha256}  ${assetName}\n`, "utf8");
  const signatureBytes = crypto.sign(null, sumsBytes, privateKey);
  const signatureBase64 = signatureBytes.toString("base64");
  return { publicKeyPem, privateKey, sha256, sumsBytes, signatureBytes, signatureBase64 };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("install source detection (PA-11)", () => {
  test("detects homebrew, npm, standalone, and source installs accurately", () => {
    expect(
      detectInstallSource({
        execPath: "/opt/homebrew/Cellar/hansonhub/0.1.0/bin/hansonhub",
        argv1: "/opt/homebrew/bin/hansonhub",
      })
    ).toBe("homebrew");

    expect(
      detectInstallSource({
        execPath: "/home/linuxbrew/.linuxbrew/Cellar/hansonhub/0.1.0/bin/hansonhub",
        argv1: "",
      })
    ).toBe("homebrew");

    expect(
      detectInstallSource({
        execPath: "/usr/local/lib/node_modules/@hansonhub/cli-darwin-arm64/bin/hansonhub",
        argv1: "/usr/local/bin/hansonhub",
      })
    ).toBe("npm");

    expect(
      detectInstallSource({
        execPath: "/usr/local/bin/bun",
        argv1: "/Users/dev/.npm/_npx/0123456789abcdef/node_modules/@hansonhub/cli/dist/cli.js",
      })
    ).toBe("npm");

    expect(
      detectInstallSource({
        execPath: "/Users/dev/.hansonhub/bin/hansonhub",
        argv1: "",
      })
    ).toBe("standalone");

    expect(
      detectInstallSource({
        execPath: "C:\\Users\\dev\\bin\\hansonhub.exe",
        argv1: "",
      })
    ).toBe("standalone");

    expect(
      detectInstallSource({
        execPath: "/opt/homebrew/bin/bun",
        argv1: "/repo/src/cli/index.ts",
      })
    ).toBe("source");

    expect(getUpgradeCommandForSource("homebrew")).toBe("brew upgrade hansonhub");
    expect(getUpgradeCommandForSource("npm", "1.0.0")).toBe("npm i -g @hansonhub/cli@latest");
  });

  test("an npm beta installation checks and recommends its own channel", async () => {
    const urls: string[] = [];
    const result = await performUpdate({
      currentVersion: "0.1.0-beta.18", installSource: "npm",
      fetchImpl: (async (url: string) => {
        urls.push(url);
        return Response.json({ version: "0.1.0-beta.19" });
      }) as unknown as typeof fetch,
    });
    expect(urls).toEqual(["https://registry.npmjs.org/@hansonhub%2fcli/beta"]);
    expect(result.updateCommand).toBe("npm i -g @hansonhub/cli@beta");
  });

  test("a registry outage cannot silently move a beta check to a stable or draft release", async () => {
    const result = await checkForUpdates({
      currentVersion: "0.1.0-beta.18", installSource: "npm",
      fetchImpl: (async (url: string) => url.endsWith("/releases?per_page=100") ? Response.json([
        { tag_name: "portal-ui-v0.1.0-beta.20-abcdef0" },
        { tag_name: "v0.2.0" }, { tag_name: "v0.2.1-beta.1", draft: true },
        { tag_name: "v0.1.0-beta.9" }, { tag_name: "v0.1.0-beta.19" },
      ]) : new Response(null, { status: 503 })) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ source: "github", latestVersion: "0.1.0-beta.19",
      status: "update_available", updateCommand: "npm i -g @hansonhub/cli@beta" });
  });

  test("performUpdate prints package manager command for npm and homebrew without touching files", async () => {
    const fetchMock = (async () =>
      Response.json({ version: "9.9.9" })) as unknown as typeof fetch;

    const npmResult = await performUpdate({
      currentVersion: "0.1.0",
      installSource: "npm",
      fetchImpl: fetchMock,
    });
    expect(npmResult.status).toBe("managed_externally");
    expect(npmResult.updateCommand).toBe("npm i -g @hansonhub/cli@latest");
    expect(npmResult.replaced).toBe(false);

    const brewResult = await performUpdate({
      currentVersion: "0.1.0",
      installSource: "homebrew",
      fetchImpl: fetchMock,
    });
    expect(brewResult.status).toBe("managed_externally");
    expect(brewResult.updateCommand).toBe("brew upgrade hansonhub");
    expect(brewResult.replaced).toBe(false);
  });
});

describe("Ed25519 signature & SHA-256 verification (PA-11)", () => {
  test("accepts valid signed SHA256SUMS.txt with both base64 and raw 64-byte signatures", () => {
    const binary = Buffer.from("fake-hansonhub-binary-v0.2.0");
    const assetName = "hansonhub-macos-arm64";
    const bundle = createSignedBundle(assetName, binary);

    const okBase64 = verifySignedArtifact({
      artifactBytes: binary,
      assetName,
      sumsBytes: bundle.sumsBytes,
      signature: bundle.signatureBase64,
      publicKeyPem: bundle.publicKeyPem,
    });
    expect(okBase64.valid).toBe(true);
    expect(okBase64.expectedSha256).toBe(bundle.sha256);

    const okRaw = verifySignedArtifact({
      artifactBytes: binary,
      assetName,
      sumsBytes: bundle.sumsBytes,
      signature: bundle.signatureBytes,
      publicKeyPem: bundle.publicKeyPem,
    });
    expect(okRaw.valid).toBe(true);
  });

  test("rejects missing signature (checksum alone must fail closed)", () => {
    const binary = Buffer.from("fake-binary");
    const assetName = "hansonhub-linux-x64";
    const bundle = createSignedBundle(assetName, binary);

    expect(
      verifySignedArtifact({
        artifactBytes: binary,
        assetName,
        sumsBytes: bundle.sumsBytes,
        signature: null,
        publicKeyPem: bundle.publicKeyPem,
      }).valid
    ).toBe(false);

    expect(
      verifySignedArtifact({
        artifactBytes: binary,
        assetName,
        sumsBytes: bundle.sumsBytes,
        signature: "",
        publicKeyPem: bundle.publicKeyPem,
      }).valid
    ).toBe(false);
  });

  test("rejects tampered binary, tampered SHA256SUMS.txt, forged signature, and empty/non-Ed25519 key", () => {
    const binary = Buffer.from("authentic-binary-payload");
    const assetName = "hansonhub-linux-x64";
    const bundle = createSignedBundle(assetName, binary);
    const otherKey = generateEd25519KeyPair();

    // Tampered binary
    const tamperedBin = Buffer.from("evil-binary-payload");
    expect(
      verifySignedArtifact({
        artifactBytes: tamperedBin,
        assetName,
        sumsBytes: bundle.sumsBytes,
        signature: bundle.signatureBase64,
        publicKeyPem: bundle.publicKeyPem,
      }).valid
    ).toBe(false);

    // Tampered SHA256SUMS.txt matching tampered binary, signed with original key's old sig
    const tamperedSha = crypto.createHash("sha256").update(tamperedBin).digest("hex");
    const tamperedSums = Buffer.from(`${tamperedSha}  ${assetName}\n`, "utf8");
    expect(
      verifySignedArtifact({
        artifactBytes: tamperedBin,
        assetName,
        sumsBytes: tamperedSums,
        signature: bundle.signatureBase64,
        publicKeyPem: bundle.publicKeyPem,
      }).valid
    ).toBe(false);

    // Forged signature from a different Ed25519 key
    const forgedSig = crypto.sign(null, bundle.sumsBytes, otherKey.privateKey);
    expect(
      verifySignedArtifact({
        artifactBytes: binary,
        assetName,
        sumsBytes: bundle.sumsBytes,
        signature: forgedSig,
        publicKeyPem: bundle.publicKeyPem,
      }).valid
    ).toBe(false);

    // Empty public key fails closed
    expect(
      verifyReleaseSignature({
        sumsBytes: bundle.sumsBytes,
        signature: bundle.signatureBase64,
        publicKeyPem: "",
      }).valid
    ).toBe(false);

    // Non-Ed25519 key (RSA) is rejected
    const { publicKey: rsaPub } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    expect(
      verifyReleaseSignature({
        sumsBytes: bundle.sumsBytes,
        signature: bundle.signatureBase64,
        publicKeyPem: rsaPub.export({ type: "spki", format: "pem" }).toString(),
      }).valid
    ).toBe(false);

    // Path traversal entries in SHA256SUMS.txt are ignored
    const sums = parseSha256Sums(
      `${bundle.sha256}  ../evil\n${bundle.sha256}  sub/evil\n${bundle.sha256}  ./${assetName}\n`
    );
    expect(sums.size).toBe(1);
    expect(sums.get(assetName)).toBe(bundle.sha256);
  });

  test("performUpdate downloads, verifies signature, and rejects unsigned releases without replacing binary", async () => {
    const dir = createTempDir("hanson-update-e2e-");
    const targetPath = path.join(dir, "hansonhub");
    fs.writeFileSync(targetPath, "old-version-binary");

    const newBinary = Buffer.from('#!/bin/sh\n[ "$1" = "--version" ] || exit 1\necho 0.2.0\n');
    const assetName = "hansonhub-macos-arm64";
    const bundle = createSignedBundle(assetName, newBinary);

    // Unsigned / 404 signature MUST abort without overwriting targetPath
    const unsignedFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("registry.npmjs.org")) return Response.json({ version: "0.2.0" });
      if (u.endsWith("/SHA256SUMS.txt")) return new Response(bundle.sumsBytes);
      if (u.endsWith("/SHA256SUMS.txt.sig")) return new Response("Not Found", { status: 404 });
      if (u.endsWith(`/${assetName}`)) return new Response(newBinary);
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const unsignedRes = await performUpdate({
      currentVersion: "0.1.0",
      installSource: "standalone",
      platform: "darwin",
      assetName,
      targetPath,
      publicKeyPem: bundle.publicKeyPem,
      isDaemonRunning: () => false,
      fetchImpl: unsignedFetch,
    });
    expect(unsignedRes.status).toBe("verification_failed");
    expect(unsignedRes.replaced).toBe(false);
    expect(fs.readFileSync(targetPath, "utf8")).toBe("old-version-binary");

    // Valid signed release swaps cleanly
    const signedFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("registry.npmjs.org")) return Response.json({ version: "0.2.0" });
      if (u.endsWith("/SHA256SUMS.txt")) return new Response(bundle.sumsBytes);
      if (u.endsWith("/SHA256SUMS.txt.sig")) return new Response(bundle.signatureBase64);
      if (u.endsWith(`/${assetName}`)) return new Response(newBinary);
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const signedOptions = {
      currentVersion: "0.1.0",
      installSource: "standalone",
      platform: "darwin",
      assetName,
      targetPath,
      publicKeyPem: bundle.publicKeyPem,
      isDaemonRunning: () => false,
      fetchImpl: signedFetch,
    } as const;
    let probes = 0;
    const busy = await performUpdate({ ...signedOptions, isDaemonRunning: () => ++probes > 1 });
    expect(busy.status).toBe("busy");
    expect(fs.readFileSync(targetPath, "utf8")).toBe("old-version-binary");
    for (const platform of ["darwin", "linux", "win32"] as const) {
      const failed = await performUpdate({ ...signedOptions, platform, readInstalledVersion: () => "0.1.0" });
      expect(failed.status).toBe("replace_failed");
      expect(failed.rolledBack).toBe(true);
      expect(fs.readFileSync(targetPath, "utf8")).toBe("old-version-binary");
    }
    const signedRes = await performUpdate({
      ...signedOptions,
      readInstalledVersion: process.platform === "win32" ? () => "0.2.0" : undefined,
    });
    expect(signedRes.status).toBe("updated");
    expect(signedRes.verified).toBe(true);
    expect(signedRes.replaced).toBe(true);
    expect(fs.readFileSync(targetPath).equals(newBinary)).toBe(true);
  });
});

describe("atomic binary swap & Windows rollback (PA-11)", () => {
  test("replaces binary cleanly on POSIX and checks daemon/browser idle state", async () => {
    const dir = createTempDir("hanson-swap-posix-");
    const target = path.join(dir, "hansonhub");
    fs.writeFileSync(target, "v1");

    const swap = atomicReplaceBinary({
      targetPath: target,
      newBinaryBytes: Buffer.from("v2"),
      platform: "darwin",
    });
    expect(swap.replaced).toBe(true);
    expect(swap.rolledBack).toBe(false);
    expect(fs.readFileSync(target, "utf8")).toBe("v2");

    const busyDaemon = await checkDaemonIdleForUpdate({
      isDaemonRunning: () => true,
      activeBrowsersCount: () => 0,
    });
    expect(busyDaemon.safeToRestart).toBe(false);

    const busyBrowser = await checkDaemonIdleForUpdate({
      isDaemonRunning: () => false,
      activeBrowsersCount: () => 2,
    });
    expect(busyBrowser.safeToRestart).toBe(false);

    const idle = await checkDaemonIdleForUpdate({
      isDaemonRunning: () => false,
      activeBrowsersCount: () => 0,
    });
    expect(idle.safeToRestart).toBe(true);
  });

  test("keeps the previous binary recoverable when restoring a failed replacement also fails", () => {
    const dir = createTempDir("hanson-swap-recovery-");
    const target = path.join(dir, "hansonhub");
    fs.writeFileSync(target, "original");
    const swap = atomicReplaceBinary({
      targetPath: target, newBinaryBytes: Buffer.from("bad"), platform: "linux",
      healthCheck: () => { throw Error("startup failed"); },
      renameSyncImpl: (from, to) => {
        if (String(from).endsWith(".old")) throw Error("restore denied");
        fs.renameSync(from, to);
      },
    });
    expect(swap).toMatchObject({ replaced: false, rolledBack: false, error: "startup failed" });
    expect(fs.readFileSync(swap.backupPath!, "utf8")).toBe("original");
  });

  test("performs Windows .old rename-aside swap and rolls back automatically on failure", () => {
    const dir = createTempDir("hanson-swap-win-");
    const target = path.join(dir, "hansonhub.exe");
    const backup = `${target}.old`;
    fs.writeFileSync(target, "original-win-exe");

    // 1. Successful Windows rename-aside swap
    const okOps: Array<[string, string]> = [];
    const okSwap = atomicReplaceBinary({
      targetPath: target,
      newBinaryBytes: Buffer.from("new-win-exe"),
      platform: "win32",
      renameSyncImpl: (from, to) => {
        okOps.push([path.basename(String(from)), path.basename(String(to))]);
        fs.renameSync(from, to);
      },
    });
    expect(okSwap.replaced).toBe(true);
    expect(okSwap.rolledBack).toBe(false);
    expect(okOps[0]).toEqual(["hansonhub.exe", "hansonhub.exe.old"]);
    expect(okOps[1]?.[1]).toBe("hansonhub.exe");
    expect(fs.readFileSync(target, "utf8")).toBe("new-win-exe");
    expect(fs.existsSync(backup)).toBe(false);

    // 2. Failing Windows swap triggers rollback restoring original executable
    let renameAttempt = 0;
    const failSwap = atomicReplaceBinary({
      targetPath: target,
      newBinaryBytes: Buffer.from("broken-win-exe"),
      platform: "win32",
      renameSyncImpl: (from, to) => {
        renameAttempt += 1;
        if (renameAttempt === 2) {
          throw new Error("EACCES: simulated rename failure");
        }
        fs.renameSync(from, to);
      },
    });
    expect(failSwap.replaced).toBe(false);
    expect(failSwap.rolledBack).toBe(true);
    expect(failSwap.error).toContain("EACCES");
    expect(fs.readFileSync(target, "utf8")).toBe("new-win-exe");
    expect(fs.existsSync(backup)).toBe(false);
  });
});

describe("zero-prereq launcher & platform packaging (PA-09)", () => {
  test("resolves matching optionalDependency platform binaries including musl detection", () => {
    expect(launcher.getPlatformPackageSpec({ platform: "darwin", arch: "arm64" })).toEqual({
      pkg: "@hansonhub/cli-darwin-arm64",
      bin: "hansonhub",
    });
    expect(launcher.getPlatformPackageSpec({ platform: "linux", arch: "x64", isMusl: true })).toEqual({
      pkg: "@hansonhub/cli-linux-x64-musl",
      bin: "hansonhub",
    });
    expect(launcher.getPlatformPackageSpec({ platform: "linux", arch: "arm64", isMusl: false })).toEqual({
      pkg: "@hansonhub/cli-linux-arm64",
      bin: "hansonhub",
    });
    expect(launcher.getPlatformPackageSpec({ platform: "win32", arch: "x64" })).toEqual({
      pkg: "@hansonhub/cli-win32-x64",
      bin: "hansonhub.exe",
    });

    expect(
      launcher.detectLinuxMusl({
        platform: "linux",
        arch: "x64",
        report: { header: { glibcVersionRuntime: "2.39" } },
      })
    ).toBe(false);
    expect(
      launcher.detectLinuxMusl({
        platform: "linux",
        arch: "x64",
        report: { header: { glibcVersionRuntime: undefined } },
      })
    ).toBe(true);
    expect(
      launcher.detectLinuxMusl({
        platform: "linux",
        arch: "arm64",
        report: null,
        existsSync: (p: string) => p === "/lib/ld-musl-aarch64.so.1",
      })
    ).toBe(true);

    const dir = createTempDir("hanson-launcher-");
    const optPkgDir = path.join(dir, "node_modules", "@hansonhub", "cli-darwin-arm64");
    const optBin = path.join(optPkgDir, "bin", "hansonhub");
    fs.mkdirSync(path.dirname(optBin), { recursive: true });
    fs.writeFileSync(path.join(optPkgDir, "package.json"), "{}");
    fs.writeFileSync(optBin, "#!/bin/sh\necho ok\n");

    const foundOpt = launcher.resolveNativeBinary({
      platform: "darwin",
      arch: "arm64",
      resolveModule: (id: string) =>
        id === "@hansonhub/cli-darwin-arm64/package.json"
          ? path.join(optPkgDir, "package.json")
          : (() => {
              throw new Error("not found");
            })(),
      homeDir: dir,
      env: {},
    });
    expect(foundOpt).toEqual({
      source: "optional_dependency",
      packageName: "@hansonhub/cli-darwin-arm64",
      path: optBin,
    });

    // Cached ~/.hansonhub/bin fallback when optionalDependency is missing (--omit=optional)
    const fakeHome = path.join(dir, "hanson-home");
    const cachedBin = path.join(fakeHome, "bin", "hansonhub");
    fs.mkdirSync(path.dirname(cachedBin), { recursive: true });
    fs.writeFileSync(cachedBin, "cached-bin");

    const foundCached = launcher.resolveNativeBinary({
      platform: "darwin",
      arch: "arm64",
      resolveModule: () => {
        throw new Error("MODULE_NOT_FOUND");
      },
      env: { HANSONHUB_HOME: fakeHome },
      homeDir: dir,
    });
    expect(foundCached).toEqual({
      source: "cached_bin",
      packageName: null,
      path: cachedBin,
    });

    // Clear 1-line instructions when missing
    const msg = launcher.formatMissingBinaryMessage({
      pkg: "@hansonhub/cli-darwin-arm64",
      bin: "hansonhub",
    });
    expect(msg).toContain("Bun 1.2+");
    expect(msg).toContain("brew install kxnghans/tap/hansonhub");
    expect(msg).toContain("https://github.com/kxnghans/HansOnHub/releases");
  });

  test("packagePlatformBins generates os/cpu/libc manifests and injects optionalDependencies into staging copy", () => {
    const dir = createTempDir("hanson-pkg-bins-");
    const inputDir = path.join(dir, "release-assets");
    const outputDir = path.join(dir, "npm-platform-pkgs");
    const stagingPkgPath = path.join(dir, "package.json");
    fs.mkdirSync(inputDir, { recursive: true });
    fs.writeFileSync(stagingPkgPath, JSON.stringify({ name: "@hansonhub/cli", version: "0.2.0" }));

    for (const target of PLATFORM_BINARY_TARGETS) {
      fs.writeFileSync(path.join(inputDir, target.assetName), `bin-${target.assetName}`);
    }

    const result = packagePlatformBins({
      inputDir,
      outputDir,
      version: "0.2.0",
      injectOptionalDepsPath: stagingPkgPath,
    });

    expect(result.packaged).toHaveLength(PLATFORM_BINARY_TARGETS.length);
    expect(result.missing).toHaveLength(0);

    const muslPkg = JSON.parse(
      fs.readFileSync(path.join(outputDir, "cli-linux-x64-musl", "package.json"), "utf8")
    ) as { name: string; version: string; os: string[]; cpu: string[]; libc: string[] };
    expect(muslPkg).toMatchObject({
      name: "@hansonhub/cli-linux-x64-musl",
      version: "0.2.0",
      os: ["linux"],
      cpu: ["x64"],
      libc: ["musl"],
    });

    const stagedRoot = JSON.parse(fs.readFileSync(stagingPkgPath, "utf8")) as {
      optionalDependencies: Record<string, string>;
    };
    expect(stagedRoot.optionalDependencies["@hansonhub/cli-darwin-arm64"]).toBe("0.2.0");
    expect(stagedRoot.optionalDependencies["@hansonhub/cli-win32-x64"]).toBe("0.2.0");
    expect(Object.keys(stagedRoot.optionalDependencies)).toHaveLength(
      PLATFORM_BINARY_TARGETS.length
    );
  });
});
