import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCliArgs } from "../../../src/cli/args";
import {
  eligibleManagedSetup,
  existingManagedNpmProgram,
  inspectManagedNpmSource,
  installedManagedNpmPrograms,
  managedNpmServiceOptedOut,
  setManagedNpmServiceOptOut,
  stageManagedNpmProgram,
} from "../../../src/cli/managed-npm";

const VERSION = "0.1.0-beta.15";
const tempDirs: string[] = [];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-managed-npm-"));
  tempDirs.push(root);
  const npm = path.join(root, "_npx", "a012345678912345");
  const modules = path.join(npm, "node_modules");
  const pkg = path.join(modules, "@hansonhub", "cli");
  const entry = path.join(pkg, "dist", "cli.js");
  const bun = path.join(root, process.platform === "win32" ? "bun.exe" : "bun");
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "@hansonhub/cli", version: VERSION }));
  fs.writeFileSync(entry, "export {}");
  fs.writeFileSync(bun, "fixture");
  fs.mkdirSync(path.join(modules, "dependency"));
  fs.writeFileSync(path.join(modules, "dependency", "index.js"), "export default 'dependency';");
  fs.mkdirSync(path.join(modules, ".bin"));
  fs.writeFileSync(path.join(modules, ".bin", "shim"), "not copied");
  return { root, npm, modules, pkg, entry, bun, home: path.join(root, "state") };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("documented npm setup persistence", () => {
  test("a clean packaged setup is eligible; CI, override, port and opt-out skip", () => {
    const defaults = { port: 4321, env: {} };
    expect(eligibleManagedSetup(defaults)).toBe(true);
    expect(eligibleManagedSetup({ ...defaults, disabled: true })).toBe(false);
    expect(eligibleManagedSetup({ ...defaults, nonDefaultContext: true })).toBe(false);
    expect(eligibleManagedSetup({ ...defaults, explicitPort: 4321 })).toBe(false);
    expect(eligibleManagedSetup({ ...defaults, port: 4322 })).toBe(false);
    expect(eligibleManagedSetup({ ...defaults, env: { CI: "true" } })).toBe(false);
    expect(eligibleManagedSetup({ ...defaults, env: { HANSONHUB_HOME: "/isolated" } })).toBe(false);
    expect(eligibleManagedSetup({ ...defaults, env: { HANSONHUB_RELAY_URL: "https://example.test" } })).toBe(false);
  });

  test("read-only no-argument invocation remains help; flags are explicit", () => {
    expect(parseCliArgs([])).toEqual({ command: "help" });
    expect(parseCliArgs(["init", "--auto", "--no-service"])).toMatchObject({ noService: true });
    expect(parseCliArgs(["up", "--no-service"])).toMatchObject({ noService: true });
    expect(parseCliArgs(["service", "uninstall", "--with-browsers"])).toMatchObject({ withBrowsers: true });
    expect(() => parseCliArgs(["service", "status", "--with-browsers"])).toThrow();
  });

  test("atomically copies the already-installed version and retains it after npm cache eviction", () => {
    const f = fixture();
    const source = inspectManagedNpmSource(VERSION, f.entry, f.bun, f.root);
    expect(source).toBeTruthy();
    if (!source) throw new Error("fixture source unsupported");
    const program = stageManagedNpmProgram(f.home, source);
    const nodeModules = path.join(f.home, "npm-runtime", VERSION, "node_modules");
    expect(program.scriptPath).toBe(path.join(nodeModules, "@hansonhub", "cli", "dist", "cli.js"));
    expect(fs.existsSync(path.join(nodeModules, ".bin"))).toBe(false);
    expect(fs.readFileSync(path.join(nodeModules, "dependency", "index.js"), "utf8")).toBe("export default 'dependency';");
    fs.rmSync(f.npm, { recursive: true, force: true });
    expect(stageManagedNpmProgram(f.home, source)).toEqual(program);
    expect(existingManagedNpmProgram(f.home, source)).toEqual(program);
    expect(fs.readFileSync(program.scriptPath, "utf8")).toBe("export {}");
  });

  test("rejects wrong package version and npm-cache Bun without snapshots", () => {
    const f = fixture();
    expect(inspectManagedNpmSource("0.0.1", f.entry, f.bun, f.root)).toBeNull();
    const ephemeralBun = path.join(f.npm, path.basename(f.bun));
    fs.copyFileSync(f.bun, ephemeralBun);
    expect(inspectManagedNpmSource(VERSION, f.entry, ephemeralBun, f.root)).toBeNull();
    expect(inspectManagedNpmSource(VERSION, f.entry.replace("_npx", "not-npx"), f.bun, f.root)).toBeNull();
    expect(inspectManagedNpmSource(VERSION, f.entry, f.bun, f.npm)).toBeNull();
    expect(fs.existsSync(f.home)).toBe(false);
  });

  test("retains an older registered generation when invoked from a newer package", () => {
    const f = fixture();
    const source = inspectManagedNpmSource(VERSION, f.entry, f.bun, f.root);
    if (!source) throw new Error("fixture source unsupported");
    const old = stageManagedNpmProgram(f.home, source);
    const newer = { ...source, version: "0.1.0-beta.16" };
    expect(installedManagedNpmPrograms(f.home, newer)).toEqual([old]);
    expect(existingManagedNpmProgram(f.home, newer)).toBeNull();
  });

  test.skipIf(process.platform === "win32")("refuses linked dependencies and redirects outside managed home", () => {
    const f = fixture();
    const source = inspectManagedNpmSource(VERSION, f.entry, f.bun, f.root);
    if (!source) throw new Error("fixture source unsupported");
    fs.symlinkSync(f.bun, path.join(f.modules, "linked-file"));
    expect(() => stageManagedNpmProgram(f.home, source)).toThrow("unsupported file");
    expect(fs.readdirSync(path.join(f.home, "npm-runtime"))).toHaveLength(0);
    fs.rmdirSync(path.join(f.home, "npm-runtime"));
    fs.symlinkSync(f.root, path.join(f.home, "npm-runtime"), "dir");
    expect(() => stageManagedNpmProgram(f.home, source)).toThrow("must not be redirected");
  });

  test("explicit removal is remembered; explicit install clears the marker", () => {
    const f = fixture();
    expect(managedNpmServiceOptedOut(f.home)).toBe(false);
    setManagedNpmServiceOptOut(f.home, true);
    setManagedNpmServiceOptOut(f.home, true);
    expect(managedNpmServiceOptedOut(f.home)).toBe(true);
    setManagedNpmServiceOptOut(f.home, false);
    expect(managedNpmServiceOptedOut(f.home)).toBe(false);
  });
});
