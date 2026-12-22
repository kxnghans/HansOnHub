import fs from "node:fs";
import path from "node:path";

export interface PlatformBinaryTarget {
  /** npm package name published as an optionalDependency of `@hansonhub/cli`. */
  packageName: string;
  /** Directory name under the output staging folder. */
  dirName: string;
  /** Release binary filename produced by `release.yml`. */
  assetName: string;
  /** Filename placed inside `<pkg>/bin/`. */
  binName: "hansonhub" | "hansonhub.exe";
  os: readonly string[];
  cpu: readonly string[];
  libc?: readonly string[];
}

export const PLATFORM_BINARY_TARGETS: readonly PlatformBinaryTarget[] = [
  {
    packageName: "@hansonhub/cli-darwin-arm64",
    dirName: "cli-darwin-arm64",
    assetName: "hansonhub-macos-arm64",
    binName: "hansonhub",
    os: ["darwin"],
    cpu: ["arm64"],
  },
  {
    packageName: "@hansonhub/cli-darwin-x64",
    dirName: "cli-darwin-x64",
    assetName: "hansonhub-macos-x64",
    binName: "hansonhub",
    os: ["darwin"],
    cpu: ["x64"],
  },
  {
    packageName: "@hansonhub/cli-linux-x64",
    dirName: "cli-linux-x64",
    assetName: "hansonhub-linux-x64",
    binName: "hansonhub",
    os: ["linux"],
    cpu: ["x64"],
    libc: ["glibc"],
  },
  {
    packageName: "@hansonhub/cli-linux-x64-musl",
    dirName: "cli-linux-x64-musl",
    assetName: "hansonhub-linux-x64-musl",
    binName: "hansonhub",
    os: ["linux"],
    cpu: ["x64"],
    libc: ["musl"],
  },
  {
    packageName: "@hansonhub/cli-linux-arm64",
    dirName: "cli-linux-arm64",
    assetName: "hansonhub-linux-arm64",
    binName: "hansonhub",
    os: ["linux"],
    cpu: ["arm64"],
    libc: ["glibc"],
  },
  {
    packageName: "@hansonhub/cli-linux-arm64-musl",
    dirName: "cli-linux-arm64-musl",
    assetName: "hansonhub-linux-arm64-musl",
    binName: "hansonhub",
    os: ["linux"],
    cpu: ["arm64"],
    libc: ["musl"],
  },
  {
    packageName: "@hansonhub/cli-win32-x64",
    dirName: "cli-win32-x64",
    assetName: "hansonhub-windows-x64.exe",
    binName: "hansonhub.exe",
    os: ["win32"],
    cpu: ["x64"],
  },
] as const;

export interface GeneratedPlatformPackageManifest {
  name: string;
  version: string;
  description: string;
  license: string;
  repository: { type: "git"; url: string };
  homepage: string;
  publishConfig: { access: "public" };
  os: string[];
  cpu: string[];
  libc?: string[];
  files: string[];
  preferUnplugged: true;
}

export function buildPlatformPackageManifest(
  target: PlatformBinaryTarget,
  version: string
): GeneratedPlatformPackageManifest {
  return {
    name: target.packageName,
    version,
    description: `Prebuilt HansOnHub CLI binary for ${target.os.join(",")}-${target.cpu.join(",")}${target.libc ? `-${target.libc.join(",")}` : ""}`,
    license: "MIT",
    repository: {
      type: "git",
      url: "git+https://github.com/kxnghans/HansOnHub.git",
    },
    homepage: "https://hansonhub.dev",
    publishConfig: {
      access: "public",
    },
    os: [...target.os],
    cpu: [...target.cpu],
    ...(target.libc ? { libc: [...target.libc] } : {}),
    files: ["bin"],
    preferUnplugged: true,
  };
}

export function buildOptionalDependenciesMap(
  version: string,
  targets: readonly PlatformBinaryTarget[] = PLATFORM_BINARY_TARGETS
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const target of targets) {
    map[target.packageName] = version;
  }
  return map;
}

export interface PackagePlatformBinsOptions {
  inputDir: string;
  outputDir: string;
  version: string;
  allowMissing?: boolean;
  injectOptionalDepsPath?: string;
}

export function packagePlatformBins(options: PackagePlatformBinsOptions): {
  packaged: PlatformBinaryTarget[];
  missing: PlatformBinaryTarget[];
  optionalDependencies: Record<string, string>;
} {
  fs.mkdirSync(options.outputDir, { recursive: true });
  const packaged: PlatformBinaryTarget[] = [];
  const missing: PlatformBinaryTarget[] = [];

  for (const target of PLATFORM_BINARY_TARGETS) {
    const srcBin = path.join(options.inputDir, target.assetName);
    if (!fs.existsSync(srcBin)) {
      missing.push(target);
      if (!options.allowMissing) {
        throw new Error(`Missing release binary required for ${target.packageName}: ${srcBin}`);
      }
      continue;
    }

    const pkgDir = path.join(options.outputDir, target.dirName);
    const binDir = path.join(pkgDir, "bin");
    fs.mkdirSync(binDir, { recursive: true });

    const destBin = path.join(binDir, target.binName);
    fs.copyFileSync(srcBin, destBin);
    if (!target.os.includes("win32")) {
      fs.chmodSync(destBin, 0o755);
    }

    const manifest = buildPlatformPackageManifest(target, options.version);
    fs.writeFileSync(
      path.join(pkgDir, "package.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8"
    );
    packaged.push(target);
  }

  const optionalDependencies = buildOptionalDependenciesMap(options.version, packaged);

  if (options.injectOptionalDepsPath) {
    const pkgPath = path.resolve(options.injectOptionalDepsPath);
    const pkgJson = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as Record<string, unknown>;
    pkgJson.optionalDependencies = optionalDependencies;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkgJson, null, 2)}\n`, "utf8");
  }

  return { packaged, missing, optionalDependencies };
}

function parseArgs(argv: readonly string[]): PackagePlatformBinsOptions {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as {
    version: string;
  };

  let inputDir = path.join(repoRoot, "release-assets");
  let outputDir = path.join(repoRoot, "dist", "npm-platform-pkgs");
  let version = rootPkg.version;
  let allowMissing = false;
  let injectOptionalDepsPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--input-dir" && argv[i + 1]) {
      inputDir = path.resolve(argv[i + 1]!);
      i += 1;
    } else if (arg === "--output-dir" && argv[i + 1]) {
      outputDir = path.resolve(argv[i + 1]!);
      i += 1;
    } else if (arg === "--version" && argv[i + 1]) {
      version = argv[i + 1]!;
      i += 1;
    } else if (arg === "--inject-optional-deps" && argv[i + 1]) {
      injectOptionalDepsPath = path.resolve(argv[i + 1]!);
      i += 1;
    } else if (arg === "--allow-missing") {
      allowMissing = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { inputDir, outputDir, version, allowMissing, injectOptionalDepsPath };
}

if (import.meta.main) {
  const options = parseArgs(process.argv.slice(2));
  const result = packagePlatformBins(options);
  console.log(
    `Packaged ${result.packaged.length} platform package(s) into ${options.outputDir} for v${options.version}`
  );
  if (result.missing.length > 0) {
    console.warn(`Skipped missing target(s): ${result.missing.map((t) => t.assetName).join(", ")}`);
  }
  if (options.injectOptionalDepsPath) {
    console.log(`Injected optionalDependencies into ${options.injectOptionalDepsPath}`);
  }
}
