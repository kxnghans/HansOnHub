import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStateStore, PolicyEvaluator } from "../../../src/core";
import { BlockedOriginTracker } from "../../../src/browser/interceptor";
import { selectBrowser } from "../../../src/browser/discovery";
import { profileDirectories } from "../../../src/browser/profile-discovery";
import { AttachProfileInputSchema } from "../../../src/contracts";
import { parseCliArgs } from "../../../src/cli/args";

test("preset approval belongs only to the current parent policy, client, and resource", () => {
  const store = new SqliteStateStore(":memory:");
  try {
    const { client } = store.createClient("Test");
    store.createProfile({id:"work",name:"Work",userDataDir:"work"});
    const { revision, controls } = store.controls.read();
    store.controls.save(revision, { ...controls, hub: { ...controls.hub, strictMode: true } });
    const owner = { clientId:client.id, profileId:"work", readAllowed:true, interactMode:"approve" as const };
    const parent = "https://dashboard.stripe.com";
    const [grant] = store.applyPolicyPreset([{...owner, origin:parent}], "stripe");
    const policy = new PolicyEvaluator(store);
    const check = (url?:string) => policy.evaluateNetworkRequest(client.id,"work","https://js.stripe.com","script",url).allowed;
    expect(check(parent + "/test")).toBe(true);
    expect(check()).toBe(false);
    expect(check("https://other.test")).toBe(false);
    expect(policy.evaluateNavigation(client.id,"work","https://js.stripe.com").allowed).toBe(false);
    expect(policy.evaluateNetworkRequest(client.id,"work","https://js.stripe.com","xhr",parent).allowed).toBe(false);
    expect(policy.evaluateNetworkRequest(client.id,"work","https://js.hcaptcha.com","script",parent).allowed).toBe(false);
    expect(store.listPolicies()).toHaveLength(1);
    store.revokePolicyById(grant!.id);
    expect(check(parent)).toBe(false);
  } finally { store.close(); }
});

test("blocked origins survive restart, exclude trackers and paths, and expire on the rolling clock", () => {
  const dir = mkdtempSync(join(tmpdir(),"hh-blocked-"));
  const db = join(dir,"state.db");
  let store = new SqliteStateStore(db);
  try {
    const {client} = store.createClient("Agent");
    store.createProfile({id:"work", name:"Work",userDataDir:"work"});
    let now = Date.now();
    const tracker = () => new BlockedOriginTracker({store,clock:()=>now});
    const t = tracker();
    const base = {clientId:client.id,profileId:"work",resourceType:"script" as const};
    t.record({...base,requestUrl:"https://cdn.example.org/file?private"});
    t.record({...base,requestUrl:"https://analytics.example.org",isTracker:true});
    store.close();
    store = new SqliteStateStore(db);
    expect(tracker().list({includeTrackers:true}).map(entry=>entry.origin)).toEqual(["https://cdn.example.org"]);
    now += 86400001;
    expect(tracker().list()).toHaveLength(0);
    expect(store.loadBlocked("")).toHaveLength(0);
  } finally {store.close();rmSync(dir,{recursive:true,force:true});}
});

test("a pin never silently changes to a different desktop browser", () => {
  const available = (["chrome","edge","playwright-chromium"] as const).map(kind => ({kind,executablePath:kind,version:null}));
  expect(selectBrowser("edge",undefined,available)?.kind).toBe("edge");
  expect(selectBrowser("brave",undefined,available)?.kind).toBe("playwright-chromium");
  expect(selectBrowser("brave",undefined,available.slice(0,2))).toBeUndefined();
});

test("local discovery omits account fields and accepts only a single browser directory component", () => {
  const dir = mkdtempSync(join(tmpdir(),"hh-profiles-"));
  try {
    mkdirSync(join(dir,"Profile 1"));
    writeFileSync(join(dir,"Local State"),JSON.stringify({profile:{info_cache:{"Profile 1":{user_name:"private"},"..":{}}}}));
    const found = profileDirectories(dir);
    expect(found).toHaveLength(1);
    expect(JSON.stringify(found)).not.toContain("private");
    expect(AttachProfileInputSchema.safeParse(found[0]).success).toBe(true);
    for (const profileDirectory of ["..","../Default","a\\b","C:","Profile 1."])
      expect(AttachProfileInputSchema.safeParse({...found[0],profileDirectory}).success).toBe(false);
    expect(parseCliArgs(["profile","attach","work","--name","Work","--user-data-dir",dir,"--profile-directory","Profile 1"])).toMatchObject({profileDirectory:"Profile 1"});
    expect(parseCliArgs(["profile","rename","work","New name"])).toMatchObject({name:"New name"});
  } finally {rmSync(dir,{recursive:true,force:true});}
});
