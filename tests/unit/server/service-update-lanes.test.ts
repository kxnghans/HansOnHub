import {test, expect} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {ServiceUpdate, parseUpdateRequest} from "../../../src/server/service-update";
import {readRelease, writeRelease} from "../../../src/cli/service-release";
import {checkChannelMetadata, commitChannelMetadata} from "../../../src/server/update-metadata";
import {environmentForRelay, resolveUpdateLane, deviceId} from "../../../src/server/update-lane";
import {backupDatabase, updatePreflight} from "../../../src/server/update-preflight";
import {enableManagedStartup, readEnableIntent, startupFacts} from "../../../src/server/managed-startup";
import {setManagedNpmServiceOptOut} from "../../../src/cli/managed-npm";
import {DaemonServer} from "../../../src/server/daemon";
import {FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore} from "./fakes";
import type {spawnSync as SpawnSyncFn} from "node:child_process";
import type {PerformUpdateResult, UpdateCheckResult} from "../../../src/cli/update";

type SpawnSync = typeof SpawnSyncFn;
const check:UpdateCheckResult = {currentVersion:"0.1.2-beta.3",latestVersion:"0.1.2-beta.4",updateAvailable:true,
  source:"npm",status:"update_available",releaseUrl:null,error:null,upgradeCommands:[]};
const temp = (name:string) => mkdtempSync(join(tmpdir(), `hh-${name}-`));
const lane = {installationId:"mac-beta", environment:"beta" as const, channel:"beta" as const, serviceState:"registered" as const};
const make = (home:string, installs:{n:number}, identity:()=>typeof lane & Record<string,unknown> = () => lane, opts:Record<string,unknown> = {}) =>
  new ServiceUpdate(home, () => true, () => false, async () => {}, async () => {installs.n++; return {latestVersion:check.latestVersion, verified:true, replaced:true} as PerformUpdateResult;},
    {identity, preflight:() => null, ...opts});
const sums = (line:string) => Buffer.from(`${line}\n${"a".repeat(64)}  hansonhub-macos-arm64\n`);
const meta = (o:Record<string,string|number> = {}) => sums(`# hansonhub-release: version=${o.version ?? "0.1.2-beta.4"} channel=${o.channel ?? "beta"} seq=${o.seq ?? 5} expires=${o.expires ?? "2099-01-01T00:00:00Z"}`);

test("dispatch fails closed with stale results for the wrong node, lane, channel or installed version", () => {
  const home = temp("stale"), installs = {n:0};
  const service = make(home, installs);
  try {
    expect(service.request(check, {installationId:"other-node"})).toMatchObject({ok:false,status:"stale"});
    expect(service.request(check, {environment:"stable"})).toMatchObject({ok:false,status:"stale"});
    expect(service.request(check, {channel:"stable"})).toMatchObject({ok:false,status:"unsupported"});
    expect(service.request(check, {expectedVersion:"0.1.2-beta.2"})).toMatchObject({ok:false,status:"stale"});
    expect(service.request(check, {targetVersion:"0.1.2-beta.9"})).toMatchObject({ok:false,status:"stale"});
    expect(installs.n).toBe(0);
    expect(service.snapshot(0).updateState).toBe("current");
  } finally {service.stop(); rmSync(home,{recursive:true,force:true});}
});

test("an update id queues exactly one attempt and a repeat reports progress instead", async () => {
  const home = temp("idem"), installs = {n:0};
  const service = make(home, installs);
  try {
    const request = {updateId:"upd-12345678", installationId:"mac-beta", environment:"beta" as const, channel:"beta" as const,
      expectedVersion:check.currentVersion, targetVersion:check.latestVersion!};
    expect(service.request(check, request)).toMatchObject({ok:true,status:"pending"});
    expect(service.request(check, request)).toMatchObject({ok:true,message:"Update already queued."});
    expect(service.snapshot(0).updateId).toBe("upd-12345678");
    await Bun.sleep(250);
    expect(installs.n).toBe(1);
    // Boot confirms the new version: a receipt carries the same id and the id is spent.
    service.ready(check.latestVersion!);
    expect(service.snapshot(0)).toMatchObject({receipt:{updateId:"upd-12345678", version:check.latestVersion}});
    expect(service.snapshot(0).updateId).toBeUndefined();
    expect(service.request(check, request)).toMatchObject({status:"current"});
    expect(installs.n).toBe(1);
  } finally {service.stop(); rmSync(home,{recursive:true,force:true});}
});

test("an installation without a verified channel advertises no remote update", () => {
  const home = temp("nochannel");
  const service = new ServiceUpdate(home, () => true, () => true, async () => {}, undefined, {identity:() => ({environment:"stable"})});
  try {
    expect(service.snapshot(0)).toMatchObject({installMode:"managed", canRemoteUpdate:false, environment:"stable"});
    expect(service.request(check, {})).toMatchObject({ok:false,status:"unsupported"});
  } finally {service.stop(); rmSync(home,{recursive:true,force:true});}
});

test("failed preflight blocks the download and is reported, not hidden", async () => {
  const home = temp("preflight"), installs = {n:0};
  const service = make(home, installs, () => lane, {preflight:() => "Not enough free disk space to update safely."});
  try {
    service.request(check, {});
    await Bun.sleep(250);
    expect(installs.n).toBe(0);
    expect(service.snapshot(0)).toMatchObject({updateState:"failed", blocker:"Not enough free disk space to update safely."});
  } finally {service.stop(); rmSync(home,{recursive:true,force:true});}
});

test("preflight checks free disk and takes a WAL-consistent SQLite backup", async () => {
  const home = temp("backup");
  try {
    expect(updatePreflight(home, {free:() => 1, backup:() => {throw new Error("unused");}})).toContain("free disk");
    expect(updatePreflight(home, {free:() => 10 ** 12, backup:() => {throw new Error("boom");}})).toContain("back up");
    const {Database} = await import("bun:sqlite");
    const db = new Database(join(home, "hansonhub.db"));
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t(v TEXT); INSERT INTO t VALUES ('kept');");
    const copy = backupDatabase(home)!;
    const restored = new Database(copy, {readonly:true});
    expect(restored.query("SELECT v FROM t").get()).toEqual({v:"kept"});
    restored.close(); db.close();
    expect(updatePreflight(home, {free:() => 10 ** 12})).toBeNull();
  } finally {rmSync(home,{recursive:true,force:true});}
});

test("signed channel metadata expires, never goes backwards, and cannot be dropped once adopted", () => {
  const home = temp("meta");
  const want = {version:"0.1.2-beta.4", channel:"beta" as const};
  try {
    expect(checkChannelMetadata(home, sums("# plain"), want)).toBeNull(); // pre-metadata releases still install once
    expect(checkChannelMetadata(home, meta({expires:"2020-01-01T00:00:00Z"}), want)).toContain("expired");
    expect(checkChannelMetadata(home, meta({channel:"stable"}), want)).toContain("different channel");
    expect(checkChannelMetadata(home, meta({version:"0.1.2-beta.9"}), want)).toContain("does not match");
    expect(checkChannelMetadata(home, meta(), want)).toBeNull();
    commitChannelMetadata(home, meta({seq:5}));
    expect(checkChannelMetadata(home, meta({seq:4}), want)).toContain("older");
    expect(checkChannelMetadata(home, meta({seq:5}), want)).toBeNull();
    expect(checkChannelMetadata(home, sums("# plain"), want)).toContain("missing");
    commitChannelMetadata(home, meta({seq:3}));
    expect(JSON.parse(readFileSync(join(home, "service", "channel-metadata.json"), "utf8")).seq).toBe(5);
  } finally {rmSync(home,{recursive:true,force:true});}
});

test("environment and channel are explicit: a production-connected beta build is left unverified", () => {
  const home = temp("lane");
  try {
    expect(environmentForRelay("https://relay.hansonhub.dev/")).toBe("stable");
    expect(environmentForRelay("https://beta-relay.hansonhub.dev")).toBe("beta");
    expect(environmentForRelay("http://127.0.0.1:8788")).toBe("development");
    expect(environmentForRelay(undefined)).toBe("development");
    expect(resolveUpdateLane(home, "https://relay.hansonhub.dev", "0.1.2-beta.4")).toEqual({environment:"stable"});
    expect(resolveUpdateLane(home, "http://127.0.0.1:8788", "0.1.2")).toEqual({environment:"development"});
    expect(existsSync(join(home, "service", "lane.json"))).toBe(false);
    const beta = temp("lane-beta");
    try {
      expect(resolveUpdateLane(beta, "https://beta-relay.hansonhub.dev", "0.1.2-beta.4")).toEqual({environment:"beta", channel:"beta"});
      // Recorded once; a later run on another build does not flip it.
      expect(resolveUpdateLane(beta, "https://beta-relay.hansonhub.dev", "0.1.2")).toEqual({environment:"beta", channel:"beta"});
    } finally {rmSync(beta,{recursive:true,force:true});}
  } finally {rmSync(home,{recursive:true,force:true});}
});

test("device grouping id is random, owner-user scoped and only created on request", () => {
  const user = temp("user");
  try {
    expect(deviceId(user)).toBeUndefined();
    const id = deviceId(user, true)!;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(deviceId(user)).toBe(id);
  } finally {rmSync(user,{recursive:true,force:true});}
});

test("relay payload keeps only well-formed identity fields", () => {
  expect(parseUpdateRequest({targetVersion:"0.1.2-beta.4", updateId:"upd-12345678", environment:"beta", channel:"beta", installationId:"mac", expectedVersion:"0.1.2-beta.3", enableManaged:true, extra:"x"}))
    .toEqual({targetVersion:"0.1.2-beta.4", updateId:"upd-12345678", environment:"beta", channel:"beta", installationId:"mac", expectedVersion:"0.1.2-beta.3", enableManaged:true});
  expect(parseUpdateRequest({targetVersion:"latest; rm", updateId:"x", environment:"prod", channel:"nightly", enableManaged:"yes"}))
    .toEqual({targetVersion:undefined, updateId:undefined, installationId:undefined, environment:undefined, channel:undefined, expectedVersion:undefined, enableManaged:undefined});
});

function npmSource(root:string, version:string) {
  const nodeModules = join(root, "node_modules"), pkg = join(nodeModules, "@hansonhub", "cli");
  mkdirSync(join(pkg, "dist"), {recursive:true});
  writeFileSync(join(pkg, "package.json"), JSON.stringify({name:"@hansonhub/cli", version}));
  writeFileSync(join(pkg, "dist", "cli.js"), "//");
  return {nodeModules, execPath:process.execPath, version};
}

test("startup states stay distinct and opted-out homes are never re-enabled", async () => {
  const home = temp("startup"), userHome = temp("startup-user"), source = npmSource(temp("startup-src"), "0.1.2-beta.3");
  const spawnImpl = (() => ({status:0, stdout:"", stderr:""})) as unknown as SpawnSync;
  const request = {updateId:"upd-12345678", targetVersion:"0.1.2-beta.4", expectedVersion:"0.1.2-beta.3", installationId:"mac-beta", environment:"beta" as const, channel:"beta" as const};
  const base = {home, port:45123, version:"0.1.2-beta.3", platform:"darwin" as const, spawnImpl, userHome, restart:async () => {}, whenIdle:async () => {}};
  try {
    expect(startupFacts(home, 45123, "0.1.2-beta.3", {platform:"freebsd" as NodeJS.Platform})).toEqual({state:"unsupported", canEnable:false});
    expect(startupFacts(home, 45123, "0.1.2-beta.3", {platform:"darwin", userHome, source:null})).toEqual({state:"unsupported", canEnable:false});
    expect(startupFacts(home, 45123, "0.1.2-beta.3", {platform:"darwin", userHome, source})).toEqual({state:"missing", canEnable:true});
    setManagedNpmServiceOptOut(home, true);
    expect(startupFacts(home, 45123, "0.1.2-beta.3", {platform:"darwin", userHome, source})).toEqual({state:"opted_out", canEnable:false});
    expect(enableManagedStartup({...base, request, source})).toMatchObject({ok:false, status:"opted_out"});
    expect(existsSync(join(userHome, "Library"))).toBe(false);
    expect(readEnableIntent(home)).toBeUndefined();
    setManagedNpmServiceOptOut(home, false);
    expect(enableManagedStartup({...base, request:{...request, expectedVersion:"0.1.2-beta.2"}, source})).toMatchObject({ok:false, status:"stale"});
    expect(enableManagedStartup({...base, request, source:null})).toMatchObject({ok:false, status:"unsupported"});
  } finally {for (const dir of [home,userHome]) rmSync(dir,{recursive:true,force:true});}
});

test("reviewed enable registers only this home's own service, then restarts into it", async () => {
  const home = temp("enable"), userHome = temp("enable-user"), source = npmSource(temp("enable-src"), "0.1.2-beta.3");
  const calls:string[] = [];
  const spawnImpl = ((cmd:string, args:string[]) => {calls.push([cmd,...args].join(" ")); return {status:0, stdout:"", stderr:""};}) as unknown as SpawnSync;
  let restarted = 0;
  const request = {updateId:"upd-12345678", targetVersion:"0.1.2-beta.4", expectedVersion:"0.1.2-beta.3", installationId:"mac-beta", environment:"beta" as const, channel:"beta" as const};
  try {
    const result = enableManagedStartup({home, port:45123, version:"0.1.2-beta.3", request, platform:"darwin", spawnImpl, userHome, source,
      restart:async () => {restarted++;}, whenIdle:async () => {}});
    expect(result).toMatchObject({ok:true, status:"waiting"});
    await Bun.sleep(100);
    expect(restarted).toBe(1);
    expect(readEnableIntent(home)).toMatchObject({updateId:"upd-12345678", target:"0.1.2-beta.4", installationId:"mac-beta"});
    // Isolated (non-default) home gets its own hashed label, so a Stable install on the same Mac keeps its service.
    expect(calls.join("\n")).toMatch(/launchctl load -w .*com\.hansonhub\.daemon-[0-9a-f]{16}\.plist/);
    expect(startupFacts(home, 45123, "0.1.2-beta.3", {platform:"darwin", userHome, source})).toEqual({state:"registered", canEnable:false});
    expect(enableManagedStartup({home, port:45123, version:"0.1.2-beta.3", request, platform:"darwin", spawnImpl, userHome, source,
      restart:async () => {throw Error("unexpected");}, whenIdle:async () => {}})).toMatchObject({ok:false, status:"stale"});
  } finally {for (const dir of [home,userHome]) rmSync(dir,{recursive:true,force:true});}
});

test("paired lane-explicit trial holds receipt until relay reconnect and replays idempotently after rollback", async () => {
  const home = temp("lane-relay"), installs = {n:0};
  const request = {updateId:"upd-lanerelay1", installationId:"mac-beta", environment:"beta" as const, channel:"beta" as const,
    expectedVersion:check.currentVersion, targetVersion:check.latestVersion!};
  try {
    writeRelease(home, {current:check.currentVersion});
    const staging = make(home, installs, () => lane);
    expect(staging.request(check, request)).toMatchObject({ok:true, status:"pending"});
    await Bun.sleep(200);
    expect(installs.n).toBe(1);
    staging.stop();

    // Simulate supervisor launching the trial binary on a paired node.
    writeRelease(home, {current:check.currentVersion, failed:check.latestVersion!});
    let commits = 0;
    const trial = new ServiceUpdate(home, () => true, () => false, async () => {throw Error("unexpected restart");}, async () => {
      installs.n++; return {latestVersion:check.latestVersion, verified:true, replaced:true} as PerformUpdateResult;
    }, {identity:() => lane, preflight:() => null, requiresRelayReconnect:() => true, relayCommitTimeoutMs:50, confirmBoot:() => {commits++;}});
    trial.ready(check.latestVersion!);
    expect(commits).toBe(0);
    expect(trial.snapshot(0)).toMatchObject({updateState:"restarting", updateVersion:check.latestVersion, updateId:"upd-lanerelay1"});
    expect(trial.snapshot(0).receipt).toBeUndefined();
    trial.confirmRelayConnected();
    expect(commits).toBe(1);
    expect(trial.snapshot(0)).toMatchObject({updateState:"current", receipt:{updateId:"upd-lanerelay1", version:check.latestVersion}});
    expect(trial.request(check, request)).toMatchObject({ok:true, status:"current", message:"Update already queued."});
    expect(installs.n).toBe(1);
    trial.stop();

    // Simulate a second trial whose relay never reconnects: rolls back without receipt and ignores same updateId replay.
    const badReq = {...request, updateId:"upd-lanerelay2"};
    writeRelease(home, {current:check.currentVersion, failed:check.latestVersion!});
    writeFileSync(join(home, "service", "dispatch.json"), JSON.stringify({updateId:badReq.updateId, target:badReq.targetVersion, expected:badReq.expectedVersion}));
    let badCommits = 0, badRestarts = 0;
    const badTrial = new ServiceUpdate(home, () => true, () => true, async () => {badRestarts++;}, async () => {
      installs.n++; return {latestVersion:check.latestVersion, verified:true, replaced:true} as PerformUpdateResult;
    }, {identity:() => lane, preflight:() => null, requiresRelayReconnect:() => true, relayCommitTimeoutMs:40, confirmBoot:() => {badCommits++;}});
    badTrial.ready(check.latestVersion!);
    await Bun.sleep(100);
    expect(badCommits).toBe(0);
    expect(badRestarts).toBe(1);
    expect(readRelease(home)).toEqual({current:check.currentVersion, failed:check.latestVersion!});
    expect(badTrial.snapshot(0)).toMatchObject({updateState:"failed", blocker:"relay_reconnect_timeout", updateId:"upd-lanerelay2"});
    expect(badTrial.request(check, badReq)).toMatchObject({ok:true, status:"failed", message:"Update already queued."});
    await Bun.sleep(150);
    expect(installs.n).toBe(1);
    badTrial.stop();
  } finally {rmSync(home,{recursive:true,force:true});}
});

function setupManagedRuntime(home: string, version: string) {
  const pkg = join(home, "npm-runtime", version, "node_modules", "@hansonhub", "cli");
  mkdirSync(join(pkg, "dist"), {recursive: true});
  writeFileSync(join(pkg, "package.json"), JSON.stringify({name: "@hansonhub/cli", version}));
  const scriptPath = join(pkg, "dist", "cli.js");
  writeFileSync(scriptPath, "//");
  return scriptPath;
}

test("Relay-dispatched daemon_update forwards request identity, blocks mismatched enableManaged, and writes dispatch/receipt", async () => {
  const home = temp("relay-p0"), scriptPath = setupManagedRuntime(home, check.currentVersion);
  mkdirSync(join(home, "service"), {recursive: true});
  writeFileSync(join(home, "service", "lane.json"), JSON.stringify({channel: "beta"}));
  const oldSvc = process.env.HANSONHUB_SERVICE;
  const oldMgr = process.env.HANSONHUB_MANAGED_RUNTIME;
  const oldArgv1 = process.argv[1];
  process.env.HANSONHUB_SERVICE = "1";
  process.env.HANSONHUB_MANAGED_RUNTIME = "1";
  process.argv[1] = scriptPath;

  const responses = new Map<string, (data: Record<string, unknown>) => void>();
  let nodeSocket: {send: (data: string) => void} | undefined;
  let connectedResolve: (() => void) | undefined;
  const connected = new Promise<void>((resolve) => {connectedResolve = resolve;});
  const relayServer = Bun.serve({
    port: 0,
    fetch(req, server) {
      if (server.upgrade(req)) return undefined;
      return new Response("upgrade required", {status: 426});
    },
    websocket: {
      open(ws) {nodeSocket = ws; connectedResolve?.();},
      message(_ws, raw) {
        const msg = JSON.parse(String(raw)) as {type?: string; id?: string};
        if (msg.type === "takeover_response" && msg.id) {
          responses.get(msg.id)?.(msg as Record<string, unknown>);
          responses.delete(msg.id);
        }
      },
    },
  });
  const sendUpdate = (id: string, payload: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${id}`)), 4000);
      responses.set(id, (msg) => {clearTimeout(timer); resolve(msg);});
      nodeSocket!.send(JSON.stringify({
        type: "takeover_request",
        id,
        profileId: "daemon-update",
        action: "daemon_update",
        payload,
        ttlMs: 5000,
      }));
    });

  const store = new FakeStateStore();
  const policy = new FakePolicyEvaluator(store);
  const daemon = new DaemonServer({
    homeDir: home,
    host: "127.0.0.1",
    port: 0,
    version: check.currentVersion,
    store,
    policy,
    browser: new FakeBrowserRuntime(store, policy),
    env: {HANSONHUB_KEYCHAIN_MODE: "file"},
    enableAutoUpdater: false,
    checkForUpdatesImpl: async () => check,
    onRequestStop: async () => {},
    relayConfig: {
      relayUrl: `http://127.0.0.1:${relayServer.port}`,
      nodeId: "mac-beta",
      relaySecret: "s".repeat(32),
    },
  });

  try {
    await daemon.start();
    await connected;

    // P0: mismatched installationId must reach ServiceUpdate.request and return stale.
    const wrongInstall = await sendUpdate("req-wrong-node", {
      targetVersion: check.latestVersion,
      updateId: "upd-wrong001",
      installationId: "other-node",
      environment: "development",
      channel: "beta",
      expectedVersion: check.currentVersion,
    });
    expect(wrongInstall.data).toMatchObject({ok: false, status: "stale"});
    expect(existsSync(join(home, "service", "dispatch.json"))).toBe(false);

    // P1: enableManaged with mismatched installationId, environment, or channel fails closed BEFORE enableManagedStartup.
    for (const [id, patch, status] of [
      ["req-en-install", {installationId: "other-node"}, "stale"],
      ["req-en-env", {environment: "stable"}, "stale"],
      ["req-en-chan", {channel: "stable"}, "unsupported"],
    ] as const) {
      const base = {
        targetVersion: check.latestVersion,
        updateId: `upd-${id}`,
        installationId: "mac-beta",
        environment: "development",
        channel: "beta",
        expectedVersion: check.currentVersion,
        enableManaged: true,
      };
      const resp = await sendUpdate(id, {...base, ...patch});
      expect(resp.data).toMatchObject({ok: false, status});
      expect(existsSync(join(home, "service", "enable-intent.json"))).toBe(false);
    }

    // P0: valid Relay daemon_update forwards updateId and persists dispatch.json.
    const okResp = await sendUpdate("req-ok", {
      targetVersion: check.latestVersion,
      updateId: "upd-relayok1",
      installationId: "mac-beta",
      environment: "development",
      channel: "beta",
      expectedVersion: check.currentVersion,
    });
    expect(okResp.data).toMatchObject({ok: true, status: "pending"});
    expect(JSON.parse(readFileSync(join(home, "service", "dispatch.json"), "utf8"))).toEqual({
      updateId: "upd-relayok1",
      target: check.latestVersion,
      expected: check.currentVersion,
    });
    await daemon.stop();

    // P0: on next boot at the target version, receipt.json is written once Relay connects.
    const targetScript = setupManagedRuntime(home, check.latestVersion!);
    process.argv[1] = targetScript;
    let reconnectedResolve: (() => void) | undefined;
    const reconnected = new Promise<void>((resolve) => {reconnectedResolve = resolve;});
    connectedResolve = reconnectedResolve;
    const store2 = new FakeStateStore();
    const policy2 = new FakePolicyEvaluator(store2);
    const daemon2 = new DaemonServer({
      homeDir: home,
      host: "127.0.0.1",
      port: 0,
      version: check.latestVersion!,
      store: store2,
      policy: policy2,
      browser: new FakeBrowserRuntime(store2, policy2),
      env: {HANSONHUB_KEYCHAIN_MODE: "file"},
      enableAutoUpdater: false,
      checkForUpdatesImpl: async () => check,
      onRequestStop: async () => {},
      relayConfig: {
        relayUrl: `http://127.0.0.1:${relayServer.port}`,
        nodeId: "mac-beta",
        relaySecret: "s".repeat(32),
      },
    });
    try {
      await daemon2.start();
      await reconnected;
      await Bun.sleep(50);
      expect(JSON.parse(readFileSync(join(home, "service", "receipt.json"), "utf8"))).toEqual({
        updateId: "upd-relayok1",
        version: check.latestVersion,
      });
    } finally {await daemon2.stop();}
  } finally {
    await daemon.stop();
    relayServer.stop(true);
    if (oldSvc === undefined) delete process.env.HANSONHUB_SERVICE; else process.env.HANSONHUB_SERVICE = oldSvc;
    if (oldMgr === undefined) delete process.env.HANSONHUB_MANAGED_RUNTIME; else process.env.HANSONHUB_MANAGED_RUNTIME = oldMgr;
    if (oldArgv1 === undefined) process.argv.splice(1, 1); else process.argv[1] = oldArgv1;
    rmSync(home, {recursive: true, force: true});
  }
}, 15_000);

test("commitChannelMetadata uses an atomic UUID temp file and leaves no pid temp artifact", () => {
  const home = temp("meta-tmp");
  try {
    commitChannelMetadata(home, meta({seq: 7}));
    expect(existsSync(join(home, "service", `channel-metadata.json.${process.pid}`))).toBe(false);
    expect(JSON.parse(readFileSync(join(home, "service", "channel-metadata.json"), "utf8"))).toEqual({
      seq: 7, version: "0.1.2-beta.4", channel: "beta",
    });
  } finally {rmSync(home, {recursive: true, force: true});}
});
