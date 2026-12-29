import { expect, test } from "bun:test";
import type { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildServicePlan, installOsService, prepareWindowsServiceStop, windowsServiceStopPath } from "../../../src/cli/service";

test("a confirmed unavailable systemd user bus doesn't leave an enrollment on repeated setup", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-service-bus-"));
  try {
    const calls: string[][] = [];
    const run = ((_cmd: string, args: string[]) => {
      calls.push(args);
      return { status: 1, stderr: "Failed to connect to user bus", stdout: "" };
    }) as typeof spawnSync;
    const options = { platform: "linux" as const, homeDir: home, userHome: home, port: 4321, spawnImpl: run };
    for (let i = 0; i < 2; i++) {
      const res = installOsService(options);
      expect(res.installed).toBe(false);
      expect(res.activationUncertain).toBe(false);
      expect(fs.existsSync(res.plan.definitionPath)).toBe(false);
    }
    expect(calls).toEqual([["--user", "daemon-reload"], ["--user", "daemon-reload"]]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("one deterministic service per home and no replacement of a foreign Windows task", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-service-owner-"));
  try {
    const options = { platform: "win32" as const, homeDir: home, port: 4321, isolated: true };
    const a = buildServicePlan(options);
    expect(a.serviceName).toBe(buildServicePlan({ ...options, port: 4322 }).serviceName);
    expect(a.serviceName).not.toBe(buildServicePlan({ ...options, homeDir: path.join(home, "other") }).serviceName);
    const calls: string[] = [];
    const run = ((_cmd: string, args: string[]) => {
      calls.push(args[0]!);
      return { status: 0, stdout: Buffer.from(a.content.replace("wscript.exe", "other.exe"), "utf16le") };
    }) as typeof spawnSync;
    expect(installOsService({ ...options, spawnImpl: run }).installed).toBe(false);
    expect(calls).toEqual(["/Query"]);
    expect(fs.existsSync(a.definitionPath)).toBe(false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a failed uninstall can restore the absence of its own Windows stop marker", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-service-stop-"));
  try {
    const options = { platform: "win32" as const, homeDir: home, port: 4321 };
    const plan = buildServicePlan(options);
    fs.mkdirSync(path.dirname(plan.definitionPath), { recursive: true });
    fs.writeFileSync(plan.definitionPath, plan.content);
    const rollback = prepareWindowsServiceStop(options);
    const marker = windowsServiceStopPath(home, 4321);
    expect(fs.existsSync(marker)).toBe(true);
    prepareWindowsServiceStop(options)();
    expect(fs.existsSync(marker)).toBe(true);
    rollback();
    expect(fs.existsSync(marker)).toBe(false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("login services retain runtime paths without relative shims or command expansion", () => {
  const base = { homeDir: "/Users/test/Hub", port: 4321, runtimePath: "/opt/node/bin:/foo&bar/100%:.:/project/node_modules/.bin" };
  const mac = buildServicePlan({ ...base, platform: "darwin" });
  expect(mac.content).toContain("<key>PATH</key>");
  expect(mac.content).toContain("/opt/node/bin:/foo&amp;bar/100%");
  expect(mac.content).not.toContain(":/project/node_modules/.bin");
  const linux = buildServicePlan({ ...base, platform: "linux" });
  expect(linux.content).toContain('Environment="PATH=/opt/node/bin:/foo&bar/100%%');
  const windows = buildServicePlan({ ...base, platform: "win32", runtimePath: "C:\\Node;.;C:\\Tools" });
  expect(windows.launcherContent).toContain('env("PATH") = "C:\\Node;C:\\Tools;');
});
