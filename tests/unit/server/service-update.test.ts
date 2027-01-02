import {test, expect} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {ServiceUpdate} from "../../../src/server/service-update";
import {readRelease, releasePath, writeRelease} from "../../../src/cli/service-release";
import type {PerformUpdateResult, UpdateCheckResult} from "../../../src/cli/update";

const check:UpdateCheckResult = {currentVersion:"0.1.2-beta.3",latestVersion:"0.1.2-beta.4",updateAvailable:true,
  source:"npm",status:"update_available",releaseUrl:null,error:null,upgradeCommands:[]};

test("only explicit managed updates stage once and never restart a busy service",async () => {
  const home = mkdtempSync(join(tmpdir(),"hh-stage-"));
  let enabled = false, idle = false, installs = 0, restarts = 0;
  const service = new ServiceUpdate(home, () => enabled, () => idle, async () => {restarts++;}, async options => {
    installs++;
    expect(options?.targetPath).toContain(home);
    return {latestVersion:check.latestVersion, verified:true,replaced:true} as PerformUpdateResult;
  });
  try {
    expect(service.request(check)).toBeUndefined();
    enabled = true;
    expect(service.request({...check,latestVersion:"0.1.3"})).toBeUndefined();
    expect(service.request(check)?.status).toBe("pending");
    service.request(check);
    await Bun.sleep(200);
    expect(service.snapshot(2)).toMatchObject({activeTabs:2,updateState:"waiting"});
    expect(installs).toBe(1);
    expect(restarts).toBe(0);
    expect(readRelease(home).pending).toBeUndefined();
    idle = true;
    await Bun.sleep(3100);
    expect(restarts).toBe(1);
    expect(readRelease(home).pending).toBe(check.latestVersion!);
  } finally {service.stop();rmSync(home,{recursive:true,force:true});}
}, 8000);

test("signature failure persists without re-downloading until explicit retry",async () => {
  const home = mkdtempSync(join(tmpdir(),"hh-failed-"));
  let installs = 0;
  const make = () => new ServiceUpdate(home, () => true, () => true, async () => {throw Error("unexpected restart");},
    async () => {installs++; return {verified:false} as PerformUpdateResult;});
  try {
    const service = make();
    service.request(check);
    await Bun.sleep(200);
    const recovered = make();
    expect(recovered.snapshot(0)).toMatchObject({updateState:"failed",updateVersion:check.latestVersion});
    expect(installs).toBe(1);
    recovered.request(check);
    await Bun.sleep(200);
    expect(installs).toBe(2);
    expect(readRelease(home).pending).toBeUndefined();
  } finally {rmSync(home,{recursive:true,force:true});}
});

test("Portal sends an explicit target and reads the unwrapped operator response", async () => {
  const {postNodeUpdate} = await import("../../../portal/src/adapters/cloud/takeover-relay");
  const original = globalThis.fetch;
  let body:unknown;
  try {
    globalThis.fetch = (async (_url:unknown, options:RequestInit) => {
      body = JSON.parse(String(options.body));
      return Response.json({ok:true,status:"pending",message:"Queued"});
    }) as unknown as typeof fetch;
    const result = await postNodeUpdate({getAccessToken:()=>"test", getRelayUrl:()=>"https://relay.test",
      takeoverE2eeKeys:new Map()}, "work", "0.1.2-beta.4");
    expect(body).toEqual({profileId:"daemon-update",action:"daemon_update",payload:{targetVersion:"0.1.2-beta.4"}});
    expect(result.status).toBe("pending");
  } finally {globalThis.fetch = original;}
});

test("Portal dispatch identity reaches the node handler unchanged and old nodes still see a plain target", async () => {
  const {postNodeUpdate} = await import("../../../portal/src/adapters/cloud/takeover-relay");
  const {parseUpdateRequest} = await import("../../../src/server/service-update");
  const original = globalThis.fetch;
  let body:{payload:Record<string,unknown>} | undefined;
  try {
    globalThis.fetch = (async (_url:unknown, options:RequestInit) => {
      body = JSON.parse(String(options.body));
      return Response.json({ok:true,status:"pending",message:"Queued"});
    }) as unknown as typeof fetch;
    const dispatch = {updateId:"upd-12345678", installationId:"mac-beta", environment:"beta" as const, channel:"beta" as const, expectedVersion:"0.1.2-beta.3"};
    await postNodeUpdate({getAccessToken:()=>"test", getRelayUrl:()=>"https://relay.test", takeoverE2eeKeys:new Map()}, "mac-beta", "0.1.2-beta.4", dispatch);
    expect(body!.payload).toEqual({targetVersion:"0.1.2-beta.4", ...dispatch});
    expect(parseUpdateRequest(body!.payload)).toMatchObject({targetVersion:"0.1.2-beta.4", updateId:"upd-12345678", installationId:"mac-beta", expectedVersion:"0.1.2-beta.3"});
    // An older node reads only targetVersion and ignores the rest.
    expect(typeof body!.payload.targetVersion).toBe("string");
  } finally {globalThis.fetch = original;}
});

function writeBinaryFixture(home: string, version: string) {
  const file = releasePath(home, version);
  mkdirSync(join(home, "service", "releases"), {recursive: true});
  writeFileSync(file, `binary:${version}`);
  return file;
}

function writeDispatchFixture(home: string, value: {updateId: string; target: string; expected: string; done?: boolean}) {
  mkdirSync(join(home, "service"), {recursive: true});
  writeFileSync(join(home, "service", "dispatch.json"), JSON.stringify(value));
}

function readReceiptFixture(home: string): {updateId?: string; version?: string} | undefined {
  try { return JSON.parse(readFileSync(join(home, "service", "receipt.json"), "utf8")); } catch { return; }
}

test("unpaired Guest node commits immediately on ready()", () => {
  const home = mkdtempSync(join(tmpdir(), "hh-guest-commit-"));
  const oldBin = writeBinaryFixture(home, "0.1.2-beta.3");
  writeBinaryFixture(home, "0.1.2-beta.4");
  writeRelease(home, {current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
  writeDispatchFixture(home, {updateId: "upd-guest001", target: "0.1.2-beta.4", expected: "0.1.2-beta.3"});
  let commits = 0;
  const service = new ServiceUpdate(home, () => true, () => true, async () => {throw Error("unexpected restart");}, undefined, {
    requiresRelayReconnect: () => false,
    confirmBoot: (dir, version) => {
      commits++;
      writeRelease(dir, {current: version});
      rmSync(oldBin, {force: true});
    },
  });
  try {
    service.ready("0.1.2-beta.4");
    expect(commits).toBe(1);
    expect(existsSync(oldBin)).toBe(false);
    expect(readRelease(home)).toEqual({current: "0.1.2-beta.4"});
    expect(readReceiptFixture(home)).toEqual({updateId: "upd-guest001", version: "0.1.2-beta.4"});
    expect(service.snapshot(0)).toMatchObject({updateState: "current", receipt: {updateId: "upd-guest001", version: "0.1.2-beta.4"}});
    expect(service.snapshot(0).updateId).toBeUndefined();
  } finally {service.stop(); rmSync(home, {recursive: true, force: true});}
});

test("paired node preserves rollback binary and pending dispatch until confirmRelayConnected() fires", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-paired-commit-"));
  const oldBin = writeBinaryFixture(home, "0.1.2-beta.3");
  writeBinaryFixture(home, "0.1.2-beta.4");
  writeRelease(home, {current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
  writeDispatchFixture(home, {updateId: "upd-relay001", target: "0.1.2-beta.4", expected: "0.1.2-beta.3"});
  let commits = 0, restarts = 0;
  const service = new ServiceUpdate(home, () => true, () => true, async () => {restarts++;}, undefined, {
    requiresRelayReconnect: () => true,
    relayCommitTimeoutMs: 5_000,
    confirmBoot: (dir, version) => {
      commits++;
      writeRelease(dir, {current: version});
      rmSync(oldBin, {force: true});
    },
  });
  try {
    service.ready("0.1.2-beta.4");
    // Before Relay connects: old binary, failed trial marker, and pending dispatch all stay intact.
    expect(commits).toBe(0);
    expect(restarts).toBe(0);
    expect(existsSync(oldBin)).toBe(true);
    expect(readRelease(home)).toEqual({current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
    expect(readReceiptFixture(home)).toBeUndefined();
    expect(service.snapshot(0)).toMatchObject({updateState: "restarting", updateVersion: "0.1.2-beta.4", updateId: "upd-relay001"});
    // Now Relay authenticates and connects: commit proceeds, old binary is removed, receipt is written.
    service.confirmRelayConnected();
    service.confirmRelayConnected(); // Idempotent on subsequent reconnects.
    expect(commits).toBe(1);
    expect(restarts).toBe(0);
    expect(existsSync(oldBin)).toBe(false);
    expect(readRelease(home)).toEqual({current: "0.1.2-beta.4"});
    expect(readReceiptFixture(home)).toEqual({updateId: "upd-relay001", version: "0.1.2-beta.4"});
    expect(service.snapshot(0)).toMatchObject({updateState: "current", receipt: {updateId: "upd-relay001", version: "0.1.2-beta.4"}});
    expect(service.snapshot(0).updateId).toBeUndefined();
  } finally {service.stop(); rmSync(home, {recursive: true, force: true});}
});

test("paired node commits cleanly when confirmRelayConnected() fires before ready()", () => {
  const home = mkdtempSync(join(tmpdir(), "hh-paired-race-"));
  const oldBin = writeBinaryFixture(home, "0.1.2-beta.3");
  writeRelease(home, {current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
  writeDispatchFixture(home, {updateId: "upd-race0001", target: "0.1.2-beta.4", expected: "0.1.2-beta.3"});
  let commits = 0;
  const service = new ServiceUpdate(home, () => true, () => true, async () => {throw Error("unexpected restart");}, undefined, {
    requiresRelayReconnect: () => true,
    relayCommitTimeoutMs: 50,
    confirmBoot: (dir, version) => {
      commits++;
      writeRelease(dir, {current: version});
      rmSync(oldBin, {force: true});
    },
  });
  try {
    service.confirmRelayConnected();
    expect(commits).toBe(0);
    service.ready("0.1.2-beta.4");
    expect(commits).toBe(1);
    expect(readReceiptFixture(home)).toEqual({updateId: "upd-race0001", version: "0.1.2-beta.4"});
    expect(service.snapshot(0)).toMatchObject({updateState: "current"});
  } finally {service.stop(); rmSync(home, {recursive: true, force: true});}
});

test("paired trial update whose Relay never reconnects times out, preserves rollback binary, and triggers rollback restart", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-relay-timeout-"));
  const oldBin = writeBinaryFixture(home, "0.1.2-beta.3");
  writeBinaryFixture(home, "0.1.2-beta.4");
  writeRelease(home, {current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
  writeDispatchFixture(home, {updateId: "upd-timeout1", target: "0.1.2-beta.4", expected: "0.1.2-beta.3"});
  let commits = 0, restarts = 0;
  const service = new ServiceUpdate(home, () => true, () => true, async () => {restarts++;}, undefined, {
    requiresRelayReconnect: () => true,
    relayCommitTimeoutMs: 60,
    confirmBoot: () => {commits++;},
  });
  try {
    service.ready("0.1.2-beta.4");
    await Bun.sleep(120);
    expect(commits).toBe(0);
    expect(restarts).toBe(1);
    expect(existsSync(oldBin)).toBe(true);
    expect(readRelease(home)).toEqual({current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
    expect(readReceiptFixture(home)).toBeUndefined();
    expect(service.snapshot(0)).toMatchObject({
      updateState: "failed",
      updateVersion: "0.1.2-beta.4",
      updateId: "upd-timeout1",
      blocker: "relay_reconnect_timeout",
    });
    // Late reconnect arriving after rollback restart started must not falsely commit.
    service.confirmRelayConnected();
    expect(commits).toBe(0);
    expect(readReceiptFixture(home)).toBeUndefined();
  } finally {service.stop(); rmSync(home, {recursive: true, force: true});}
});

test("already-committed paired node starting offline never triggers rollback", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-offline-ok-"));
  writeRelease(home, {current: "0.1.2-beta.4"});
  let restarts = 0;
  const service = new ServiceUpdate(home, () => true, () => true, async () => {restarts++;}, undefined, {
    requiresRelayReconnect: () => true,
    relayCommitTimeoutMs: 40,
  });
  try {
    service.ready("0.1.2-beta.4");
    await Bun.sleep(100);
    expect(restarts).toBe(0);
    expect(service.snapshot(0)).toMatchObject({updateState: "current"});
    expect(service.snapshot(0).blocker).toBeUndefined();
    expect(readRelease(home)).toEqual({current: "0.1.2-beta.4"});
  } finally {service.stop(); rmSync(home, {recursive: true, force: true});}
});

test("stop() cancels the relay reconnect watchdog before timeout", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-relay-stop-"));
  writeRelease(home, {current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
  let restarts = 0;
  const service = new ServiceUpdate(home, () => true, () => true, async () => {restarts++;}, undefined, {
    requiresRelayReconnect: () => true,
    relayCommitTimeoutMs: 50,
  });
  try {
    service.ready("0.1.2-beta.4");
    service.stop();
    await Bun.sleep(100);
    expect(restarts).toBe(0);
    expect(readRelease(home)).toEqual({current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});
  } finally {rmSync(home, {recursive: true, force: true});}
});

test("crash during downloading, waiting, or restarting recovers safely and replays updateId idempotently", async () => {
  // 1. Crash during downloading: active.json holds { current, failed }, never re-downloads on replay.
  const dlHome = mkdtempSync(join(tmpdir(), "hh-crash-dl-"));
  let dlInstalls = 0;
  const req = {updateId: "upd-crash001", targetVersion: "0.1.2-beta.4", expectedVersion: "0.1.2-beta.3"};
  try {
    const first = new ServiceUpdate(dlHome, () => true, () => true, async () => {}, async () => {
      dlInstalls++;
      await Bun.sleep(500);
      return {latestVersion: check.latestVersion, verified: true, replaced: true} as PerformUpdateResult;
    });
    first.request(check, req);
    await Bun.sleep(150);
    expect(first.snapshot(0).updateState).toBe("downloading");
    first.stop(); // Simulate sudden crash mid-download.
    expect(readRelease(dlHome).pending).toBeUndefined();
    expect(readRelease(dlHome).failed).toBe("0.1.2-beta.4");

    const recovered = new ServiceUpdate(dlHome, () => true, () => true, async () => {}, async () => {
      dlInstalls++;
      return {latestVersion: check.latestVersion, verified: true, replaced: true} as PerformUpdateResult;
    });
    expect(recovered.snapshot(0)).toMatchObject({updateState: "failed", updateVersion: "0.1.2-beta.4", updateId: "upd-crash001"});
    expect(recovered.request(check, req)).toMatchObject({ok: true, status: "failed", message: "Update already queued."});
    await Bun.sleep(150);
    expect(dlInstalls).toBe(1);
    recovered.stop();
  } finally {rmSync(dlHome, {recursive: true, force: true});}

  // 2. Crash during waiting: pending is still unset, replay does not start a second install.
  const waitHome = mkdtempSync(join(tmpdir(), "hh-crash-wait-"));
  let waitInstalls = 0;
  try {
    const first = new ServiceUpdate(waitHome, () => true, () => false, async () => {}, async () => {
      waitInstalls++;
      return {latestVersion: check.latestVersion, verified: true, replaced: true} as PerformUpdateResult;
    });
    first.request(check, {updateId: "upd-crash002", targetVersion: "0.1.2-beta.4", expectedVersion: "0.1.2-beta.3"});
    await Bun.sleep(200);
    expect(first.snapshot(0).updateState).toBe("waiting");
    first.stop();
    expect(readRelease(waitHome).pending).toBeUndefined();
    expect(readRelease(waitHome).failed).toBe("0.1.2-beta.4");

    const recovered = new ServiceUpdate(waitHome, () => true, () => true, async () => {}, async () => {
      waitInstalls++;
      return {latestVersion: check.latestVersion, verified: true, replaced: true} as PerformUpdateResult;
    });
    expect(recovered.snapshot(0)).toMatchObject({updateState: "failed", updateVersion: "0.1.2-beta.4", updateId: "upd-crash002"});
    expect(recovered.request(check, {updateId: "upd-crash002", targetVersion: "0.1.2-beta.4", expectedVersion: "0.1.2-beta.3"}))
      .toMatchObject({ok: true, status: "failed", message: "Update already queued."});
    await Bun.sleep(150);
    expect(waitInstalls).toBe(1);
    recovered.stop();
  } finally {rmSync(waitHome, {recursive: true, force: true});}

  // 3. Crash during restarting: pending is recorded before restart(); after rollback to current, no receipt is written.
  const rsHome = mkdtempSync(join(tmpdir(), "hh-crash-rs-"));
  let rsInstalls = 0;
  try {
    const first = new ServiceUpdate(rsHome, () => true, () => true, async () => {throw Error("crash");}, async () => {
      rsInstalls++;
      return {latestVersion: check.latestVersion, verified: true, replaced: true} as PerformUpdateResult;
    });
    writeRelease(rsHome, {current: "0.1.2-beta.3"});
    first.request(check, {updateId: "upd-crash003", targetVersion: "0.1.2-beta.4", expectedVersion: "0.1.2-beta.3"});
    await Bun.sleep(200);
    first.stop();
    expect(readRelease(rsHome)).toEqual({current: "0.1.2-beta.3", failed: "0.1.2-beta.4"});

    // Roll back to 0.1.2-beta.3: ready("0.1.2-beta.3") must NOT write a receipt for 0.1.2-beta.4.
    const rolledBack = new ServiceUpdate(rsHome, () => true, () => true, async () => {}, async () => {
      rsInstalls++;
      return {latestVersion: check.latestVersion, verified: true, replaced: true} as PerformUpdateResult;
    }, {requiresRelayReconnect: () => true, relayCommitTimeoutMs: 40});
    rolledBack.ready("0.1.2-beta.3");
    await Bun.sleep(100);
    expect(readReceiptFixture(rsHome)).toBeUndefined();
    expect(rolledBack.snapshot(0)).toMatchObject({updateState: "failed", updateVersion: "0.1.2-beta.4", updateId: "upd-crash003"});
    expect(rolledBack.request(check, {updateId: "upd-crash003", targetVersion: "0.1.2-beta.4", expectedVersion: "0.1.2-beta.3"}))
      .toMatchObject({ok: true, status: "failed", message: "Update already queued."});
    await Bun.sleep(150);
    expect(rsInstalls).toBe(1);
    rolledBack.stop();
  } finally {rmSync(rsHome, {recursive: true, force: true});}
});
