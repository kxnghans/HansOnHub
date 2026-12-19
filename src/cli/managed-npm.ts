import fs from "node:fs";
import path from "node:path";
import { HANSON_DEFAULT_PORT } from "../contracts/paths";

export type ManagedNpmSource = {
  nodeModules: string;
  execPath: string;
  version: string;
};

const entryParts = ["node_modules", "@hansonhub", "cli", "dist", "cli.js"];
const versionPattern = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;
const npxHashPattern = /^[0-9a-f]{16}$/;
const optOutFilename = "npm-service-opt-out";

/** Only the documented, npm-exec packaged bootstrap can create persistent enrollment. */
export function eligibleManagedSetup(input: {
  disabled?: boolean;
  nonDefaultContext?: boolean;
  explicitPort?: number;
  port: number;
  env: NodeJS.ProcessEnv;
}): boolean {
  return !input.disabled && !input.nonDefaultContext && input.explicitPort === undefined &&
    input.port === HANSON_DEFAULT_PORT && !input.env.CI &&
    !Object.keys(input.env).some((key) => /^HANSONHUB_/i.test(key) && Boolean(input.env[key]));
}

/** Resolve the already running package, rather than reinstalling an npm tag at login. */
export function inspectManagedNpmSource(
  version: string,
  argv1 = process.argv[1],
  execPath = process.execPath,
  npmCache = process.env.npm_config_cache ?? process.env.NPM_CONFIG_CACHE,
): ManagedNpmSource | null {
  if (!argv1 || !versionPattern.test(version)) return null;
  try {
    const entry = fs.realpathSync(argv1);
    if (!fs.statSync(entry).isFile()) return null;
    let root = entry;
    for (const part of [...entryParts].reverse()) {
      if (path.basename(root) !== part) return null;
      root = path.dirname(root);
    }
    const npx = path.dirname(root);
    if (!npxHashPattern.test(path.basename(root)) ||
      path.basename(npx).toLowerCase() !== "_npx") return null;
    if (npmCache && fs.realpathSync(path.resolve(npmCache)) !== path.dirname(npx)) return null;
    const nodeModules = path.join(root, entryParts[0]!);
    const metadata = JSON.parse(fs.readFileSync(path.join(nodeModules, "@hansonhub", "cli", "package.json"), "utf8"));
    if (metadata?.name !== "@hansonhub/cli" || metadata.version !== version) return null;
    const bun = fs.realpathSync(execPath);
    if (!/^bun(?:\.exe)?$/i.test(path.basename(bun)) ||
      !fs.statSync(bun).isFile() ||
      bun.toLowerCase().split(path.sep).includes("_npx")) return null;
    return { nodeModules, execPath: bun, version };
  } catch {
    return null;
  }
}

function runtimeRoot(homeDir: string): string {
  return path.join(homeDir, "npm-runtime");
}

function durableEntry(homeDir: string, version: string): string {
  return path.join(runtimeRoot(homeDir), version, ...entryParts);
}

export function existingManagedNpmProgram(homeDir: string, source: ManagedNpmSource) {
  const scriptPath = durableEntry(homeDir, source.version);
  try {
    const base = fs.realpathSync(homeDir);
    if (fs.realpathSync(scriptPath) !== path.join(base, "npm-runtime", source.version, ...entryParts) ||
      !fs.statSync(scriptPath).isFile()) return null;
    const pkgPath = path.join(path.dirname(scriptPath), "..", "package.json");
    if (fs.realpathSync(pkgPath) !== path.join(base, "npm-runtime", source.version, "node_modules", "@hansonhub", "cli", "package.json")) return null;
    const metadata = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (metadata?.name !== "@hansonhub/cli" || metadata.version !== source.version) return null;
    return { execPath: source.execPath, scriptPath };
  } catch {
    return null;
  }
}

/** Search only validated local generations; the native registration must still match exactly. */
export function installedManagedNpmPrograms(homeDir: string, source: ManagedNpmSource) {
  let versions: string[];
  try {
    versions = fs.readdirSync(runtimeRoot(homeDir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && versionPattern.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  return [source.version, ...versions.filter((version) => version !== source.version)]
    .flatMap((version) => {
      const program = existingManagedNpmProgram(homeDir, { ...source, version });
      return program ? [program] : [];
    });
}

/** Keep an immutable snapshot inside HansOnHub home; only promote after the copy is complete. */
export function stageManagedNpmProgram(homeDir: string, source: ManagedNpmSource) {
  const existing = existingManagedNpmProgram(homeDir, source);
  if (existing) return existing;
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const root = runtimeRoot(homeDir);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (fs.realpathSync(root) !== path.join(fs.realpathSync(homeDir), "npm-runtime")) {
    throw new Error("HansOnHub runtime directory must not be redirected");
  }
  const stage = fs.mkdtempSync(path.join(root, ".stage-"));
  try {
    fs.cpSync(source.nodeModules, path.join(stage, "node_modules"), {
      recursive: true,
      filter: (from) => {
        // Skip npm executable shims; this service invokes the bundled script directly.
        if (path.basename(from) === ".bin") return false;
        const info = fs.lstatSync(from);
        if (!info.isFile() && !info.isDirectory()) {
          throw new Error("npm runtime contains a symlink or an unsupported file");
        }
        return true;
      },
    });
    if (!fs.statSync(path.join(stage, ...entryParts)).isFile()) throw new Error("CLI bundle missing");
    try {
      fs.renameSync(stage, path.join(root, source.version));
    } catch (error) {
      // Concurrent setup may already have promoted the same package version.
      if (!existingManagedNpmProgram(homeDir, source)) throw error;
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  const program = existingManagedNpmProgram(homeDir, source);
  if (!program) throw new Error("Could not validate durable npm runtime");
  return program;
}

export function managedNpmServiceOptedOut(homeDir: string): boolean {
  return fs.existsSync(path.join(homeDir, optOutFilename));
}

export function setManagedNpmServiceOptOut(homeDir: string, optOut: boolean): void {
  const marker = path.join(homeDir, optOutFilename);
  if (!optOut) {
    fs.rmSync(marker, { force: true });
    return;
  }
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
