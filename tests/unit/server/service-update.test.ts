import {test, expect} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {ServiceUpdate} from "../../../src/server/service-update";
import {readRelease} from "../../../src/cli/service-release";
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
