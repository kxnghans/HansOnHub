import { describe, expect, it } from "bun:test";
import type { ActionCategory, Controls, PolicyCascadeRule } from "@hansonhub/contracts";
import {
  POLICY_DEFAULT_CONTROLS,
  evaluatePolicy,
  explainPolicyDecision,
  resolvePolicyControls,
} from "@hansonhub/policy";

function emptyControls(overrides?: Partial<Controls>): Controls {
  return {
    hub: {},
    node: {},
    profiles: {},
    advanced: [],
    grants: [],
    ...overrides,
  };
}

function makeCascadeRule(overrides: Partial<PolicyCascadeRule> & Pick<PolicyCascadeRule, "id" | "scopeLevel" | "tier">): PolicyCascadeRule {
  return {
    nodeId: null,
    profileId: null,
    origin: null,
    actionCategory: null,
    locked: false,
    note: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    revokedAt: null,
    ...overrides,
  };
}

/** Simple seeded PRNG (Mulberry32) for deterministic property-style testing. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("@hansonhub/policy", () => {
  it("matches PRINCIPLES.md defaults (opt-out, Read On, Write On, Files Off, Submit & delete Off)", () => {
    expect(POLICY_DEFAULT_CONTROLS.strictMode).toBe(false);
    expect(POLICY_DEFAULT_CONTROLS.read).toBe(true);
    expect(POLICY_DEFAULT_CONTROLS.write).toBe(true);
    expect(POLICY_DEFAULT_CONTROLS.files).toBe(false);
    expect(POLICY_DEFAULT_CONTROLS.submitAndDelete).toBe(false);

    const baseTarget = { profileId: "work", origin: "https://example.com", clientId: "agent-1" };
    const controls = emptyControls();

    const read = evaluatePolicy({ controls, target: baseTarget, action: "read" });
    expect(read.allowed).toBe(true);
    expect(read.reasonCode).toBe("OPT_OUT_READ_ALLOW");
    expect(read.explanation).toContain("opt-out");

    const click = evaluatePolicy({ controls, target: baseTarget, action: "click" });
    expect(click.allowed).toBe(true);
    expect(click.reasonCode).toBe("ALLOWED");

    const upload = evaluatePolicy({ controls, target: baseTarget, action: "upload" });
    expect(upload.allowed).toBe(false);
    expect(upload.reasonCode).toBe("FILES_DISABLED");
    expect(upload.explanation).toContain("Files is disabled");

    const submit = evaluatePolicy({ controls, target: baseTarget, action: "submit" });
    expect(submit.allowed).toBe(false);
    expect(submit.requiresApproval).toBe(true);
    expect(submit.reasonCode).toBe("APPROVAL_REQUIRED");
  });

  it("inherits cleanly down Global -> Device -> Profile -> Site / Client with provenance", () => {
    const controls = emptyControls({
      hub: { files: true, strictMode: false },
      node: { strictMode: true },
      profiles: { work: { strictMode: false, submitAndDelete: true } },
      sites: { "https://docs.example.com": { write: false } },
      clients: { "reader-bot": { files: false } },
    });

    const resolved = resolvePolicyControls(controls, {
      profileId: "work",
      origin: "https://docs.example.com",
      clientId: "reader-bot",
    });

    expect(resolved.controls.strictMode).toBe(false);
    expect(resolved.provenance.strictMode.sourceScope).toBe("profile");

    expect(resolved.controls.submitAndDelete).toBe(true);
    expect(resolved.provenance.submitAndDelete.sourceScope).toBe("profile");

    expect(resolved.controls.write).toBe(false);
    expect(resolved.provenance.write.sourceScope).toBe("site");

    expect(resolved.controls.files).toBe(false);
    expect(resolved.provenance.files.sourceScope).toBe("client");
  });

  it("resolves conflicting sibling Site and Client overrides in favor of the more restrictive setting", () => {
    const target = { profileId: "work", origin: "https://app.example.com", clientId: "agent-a" };

    // Case 1: Client disables write while Site allows write -> Client wins.
    const clientStricter = emptyControls({
      sites: { "https://app.example.com": { write: true, agentSecretsSignIn: "allow" } },
      clients: { "agent-a": { write: false, agentSecretsSignIn: "ask" } },
    });
    const resClientStricter = evaluatePolicy({
      controls: clientStricter,
      target,
      action: "click",
    });
    expect(resClientStricter.allowed).toBe(false);
    expect(resClientStricter.reasonCode).toBe("WRITE_DISABLED");
    expect(resClientStricter.winningScope).toBe("client");
    expect(resClientStricter.conflict).toEqual({
      control: "write",
      siteValue: true,
      clientValue: false,
      winningValue: false,
      winner: "client",
    });
    const explained = explainPolicyDecision(resClientStricter);
    expect(explained.explanation).toBe(
      "Write is disabled by this client's policy (this client's Write rule conflicted with this site's rule, so the more restrictive policy won).",
    );

    // Case 2: Site disables write while Client allows write -> Site wins (symmetric!).
    const siteStricter = emptyControls({
      sites: { "https://app.example.com": { write: false, agentSecretsSignIn: "block" } },
      clients: { "agent-a": { write: true, agentSecretsSignIn: "allow" } },
    });
    const resSiteStricter = evaluatePolicy({
      controls: siteStricter,
      target,
      action: "click",
    });
    expect(resSiteStricter.allowed).toBe(false);
    expect(resSiteStricter.reasonCode).toBe("WRITE_DISABLED");
    expect(resSiteStricter.winningScope).toBe("site");
    expect(resSiteStricter.conflict?.winner).toBe("site");

    // Case 3: Strict Mode conflict resolution (`true` wins over `false`)
    const strictConflict = emptyControls({
      sites: { "https://app.example.com": { strictMode: true } },
      clients: { "agent-a": { strictMode: false } },
    });
    const resStrictConflict = evaluatePolicy({
      controls: strictConflict,
      target,
      action: "read",
    });
    expect(resStrictConflict.allowed).toBe(false);
    expect(resStrictConflict.reasonCode).toBe("ORIGIN_NOT_ALLOWED");
    expect(resStrictConflict.winningScope).toBe("site");
    expect(resStrictConflict.conflict?.control).toBe("strictMode");
    expect(resStrictConflict.conflict?.winner).toBe("site");

    // Tri-state conflict resolution (`block` > `ask` > `allow`)
    const resolvedTri = resolvePolicyControls(siteStricter, target);
    expect(resolvedTri.controls.agentSecretsSignIn).toBe("block");
    expect(resolvedTri.provenance.agentSecretsSignIn.conflict?.winner).toBe("site");
  });

  it("enforces global pause, revoked/disabled client, hard-blocks, locked parent blocks, and Protected profiles", () => {
    const target = { profileId: "bank", origin: "https://bank.example.com", clientId: "agent-1" };
    const allowAllControls = emptyControls({
      hub: { permissionsPreset: "allow" },
    });

    // Global pause beats everything.
    const paused = evaluatePolicy({
      controls: allowAllControls,
      target,
      action: "read",
      globalPaused: true,
    });
    expect(paused.allowed).toBe(false);
    expect(paused.reasonCode).toBe("NODES_PAUSED");

    // Revoked / disabled client.
    expect(
      evaluatePolicy({ controls: allowAllControls, target, action: "read", clientRevoked: true })
        .reasonCode,
    ).toBe("CLIENT_REVOKED");
    expect(
      evaluatePolicy({
        controls: emptyControls({ clients: { "agent-1": { disabled: true } } }),
        target,
        action: "read",
      }).reasonCode,
    ).toBe("CLIENT_DISABLED");

    // Hard-blocked password_change & account_delete can NEVER be overridden.
    for (const hardAction of ["password_change", "account_delete"] as const) {
      const decision = evaluatePolicy({
        controls: allowAllControls,
        target,
        action: hardAction,
        sitePolicy: { readAllowed: true, interactMode: "allow", actionRules: { [hardAction]: "auto" } },
        temporaryGrants: [
          {
            id: "tmp-1",
            clientId: target.clientId,
            profileId: target.profileId,
            origin: target.origin,
            categories: [hardAction],
            expiresAt: "2099-01-01T00:00:00.000Z",
            remaining: 5,
          },
        ],
        now: "2026-06-01T00:00:00.000Z",
      });
      expect(decision.allowed).toBe(false);
      expect(decision.reasonCode).toBe("HARD_BLOCKED");
      expect(decision.winningScope).toBe("system");
    }

    // Locked parent block beats child override and temporary grant.
    const lockedDecision = evaluatePolicy({
      controls: allowAllControls,
      target,
      action: "click",
      sitePolicy: { readAllowed: true, interactMode: "allow" },
      cascadeRules: [
        makeCascadeRule({
          id: "org-lock",
          scopeLevel: "global_org",
          origin: "https://*.example.com",
          tier: "block",
          locked: true,
        }),
        makeCascadeRule({
          id: "origin-allow",
          scopeLevel: "origin",
          origin: "https://bank.example.com",
          tier: "auto",
          locked: false,
        }),
      ],
      temporaryGrants: [
        {
          id: "tmp-2",
          clientId: target.clientId,
          profileId: target.profileId,
          expiresAt: "2099-01-01T00:00:00.000Z",
          remaining: 1,
        },
      ],
      now: "2026-06-01T00:00:00.000Z",
    });
    expect(lockedDecision.allowed).toBe(false);
    expect(lockedDecision.reasonCode).toBe("CASCADE_LOCKED_BLOCK");
    expect(lockedDecision.policyId).toBe("org-lock");

    // Protected profile blocks opt-out fallback.
    const protectedRes = evaluatePolicy({
      controls: allowAllControls,
      target,
      action: "read",
      profileProtected: true,
    });
    expect(protectedRes.allowed).toBe(false);
    expect(protectedRes.reasonCode).toBe("PROFILE_PROTECTED");
  });

  it("handles temporary grants and expiry deterministically without escalating disabled controls", () => {
    const target = { profileId: "work", origin: "https://files.example.com", clientId: "agent-1" };
    const controls = emptyControls({ hub: { files: true } });
    const grant = {
      id: "grant-1",
      clientId: "agent-1",
      profileId: "work",
      origin: "https://files.example.com",
      categories: ["upload"] as ActionCategory[],
      expiresAt: "2026-06-01T12:00:00.000Z",
      remaining: 2,
    };

    const beforeExpiry = evaluatePolicy({
      controls,
      defaultActionRules: { upload: "ask" },
      target,
      action: "upload",
      temporaryGrants: [grant],
      now: "2026-06-01T11:59:59.000Z",
    });
    expect(beforeExpiry.allowed).toBe(true);
    expect(beforeExpiry.reasonCode).toBe("TEMPORARY_GRANT_ALLOWED");
    expect(beforeExpiry.winningScope).toBe("temporary_grant");

    const atExpiry = evaluatePolicy({
      controls,
      defaultActionRules: { upload: "ask" },
      target,
      action: "upload",
      temporaryGrants: [grant],
      now: "2026-06-01T12:00:00.000Z",
    });
    expect(atExpiry.allowed).toBe(false);
    expect(atExpiry.reasonCode).toBe("APPROVAL_REQUIRED");

    const exhausted = evaluatePolicy({
      controls,
      defaultActionRules: { upload: "ask" },
      target,
      action: "upload",
      temporaryGrants: [{ ...grant, remaining: 0 }],
      now: "2026-06-01T11:00:00.000Z",
    });
    expect(exhausted.allowed).toBe(false);

    // Non-escalation: temporary grant cannot bypass Write=Off.
    const writeOff = evaluatePolicy({
      controls: emptyControls({ clients: { "agent-1": { write: false } } }),
      target,
      action: "upload",
      temporaryGrants: [grant],
      now: "2026-06-01T11:00:00.000Z",
    });
    expect(writeOff.allowed).toBe(false);
    expect(writeOff.reasonCode).toBe("WRITE_DISABLED");
  });

  it("satisfies determinism, non-escalation, hard-block, and sibling-symmetry properties across 250 generated cases", () => {
    const rand = mulberry32(0x484f48);
    const actions: ActionCategory[] = [
      "read",
      "scroll",
      "screenshot",
      "click",
      "fill",
      "select",
      "press",
      "submit",
      "wait",
      "dialog",
      "upload",
      "download",
      "password_change",
      "account_delete",
    ];
    const pickBool = (): boolean | undefined => {
      const r = rand();
      return r < 0.34 ? undefined : r < 0.67;
    };
    const pickTri = (): "block" | "ask" | "allow" | undefined => {
      const r = rand();
      return r < 0.25 ? undefined : r < 0.5 ? "block" : r < 0.75 ? "ask" : "allow";
    };

    for (let i = 0; i < 250; i += 1) {
      const origin = "https://prop.example.com";
      const clientId = "prop-client";
      const profileId = "prop-profile";
      const action = actions[Math.floor(rand() * actions.length)]!;

      const siteLayer = {
        strictMode: pickBool(),
        read: pickBool(),
        write: pickBool(),
        files: pickBool(),
        submitAndDelete: pickBool(),
        agentSecretsSignIn: pickTri(),
      };
      const clientLayer = {
        strictMode: pickBool(),
        read: pickBool(),
        write: pickBool(),
        files: pickBool(),
        submitAndDelete: pickBool(),
        agentSecretsSignIn: pickTri(),
      };

      const controls = emptyControls({
        hub: { strictMode: pickBool(), read: pickBool(), write: pickBool(), files: pickBool() },
        node: { strictMode: pickBool(), read: pickBool(), write: pickBool(), files: pickBool() },
        profiles: { [profileId]: { strictMode: pickBool(), read: pickBool(), write: pickBool() } },
        sites: { [origin]: siteLayer },
        clients: { [clientId]: clientLayer },
      });

      const input = {
        controls,
        target: { profileId, origin, clientId },
        action,
        now: "2026-06-01T12:00:00.000Z",
        sitePolicy:
          rand() < 0.5
            ? {
                id: `pol-${i}`,
                readAllowed: rand() < 0.8,
                interactMode: (["deny", "approve", "allow"] as const)[Math.floor(rand() * 3)]!,
                grantedBy: rand() < 0.5 ? ("agent" as const) : ("operator" as const),
              }
            : null,
        profileProtected: rand() < 0.25,
      };

      // 1. Determinism
      const first = evaluatePolicy(input);
      const second = evaluatePolicy(input);
      expect(first).toEqual(second);
      expect(first.explanation.length).toBeGreaterThan(10);

      // 2. Hard-block invariant
      if (action === "password_change" || action === "account_delete") {
        expect(first.allowed).toBe(false);
        expect(first.reasonCode).toBe("HARD_BLOCKED");
      }

      // 3. Non-escalation invariant under locked parent block and global pause
      const withLockedBlock = evaluatePolicy({
        ...input,
        cascadeRules: [
          makeCascadeRule({
            id: `lock-${i}`,
            scopeLevel: "global_org",
            tier: "block",
            locked: true,
          }),
        ],
      });
      expect(withLockedBlock.allowed).toBe(false);

      const withPause = evaluatePolicy({ ...input, globalPaused: true });
      expect(withPause.allowed).toBe(false);

      // 4. Restrictive sibling symmetry when swapping Site and Client overrides
      const resolvedA = resolvePolicyControls(controls, { profileId, origin, clientId });
      const swapped = emptyControls({
        ...controls,
        sites: { [origin]: clientLayer },
        clients: { [clientId]: siteLayer },
      });
      const resolvedB = resolvePolicyControls(swapped, { profileId, origin, clientId });
      expect(resolvedA.controls.strictMode).toBe(resolvedB.controls.strictMode);
      expect(resolvedA.controls.read).toBe(resolvedB.controls.read);
      expect(resolvedA.controls.write).toBe(resolvedB.controls.write);
      expect(resolvedA.controls.files).toBe(resolvedB.controls.files);
      expect(resolvedA.controls.submitAndDelete).toBe(resolvedB.controls.submitAndDelete);
      expect(resolvedA.controls.agentSecretsSignIn).toBe(resolvedB.controls.agentSecretsSignIn);
    }
  });

  it("matches resolveControls defaults and deny-wins autoLaunchBrowser / securityConfig normalization", () => {
    expect(POLICY_DEFAULT_CONTROLS.internalPages).toBe("block");

    const controls = emptyControls({
      hub: { securityConfig: "allow" as "ask" },
      sites: { "https://bank.example.com": { autoLaunchBrowser: "block", securityConfig: "ask" } },
      clients: { "agent-1": { autoLaunchBrowser: "allow", securityConfig: "block" } },
    });
    const resolved = resolvePolicyControls(controls, {
      profileId: "work",
      origin: "https://bank.example.com",
      clientId: "agent-1",
    });
    expect(resolved.controls.autoLaunchBrowser).toBe("block");
    expect(resolved.controls.autoLaunch).toBe(false);
    expect(resolved.controls.securityConfig).toBe("block");

    const hubOnly = resolvePolicyControls(
      emptyControls({ hub: { securityConfig: "allow" as "ask" } }),
      { profileId: "work" },
    );
    expect(hubOnly.controls.securityConfig).toBe("ask");
    expect(hubOnly.controls.internalPages).toBe("block");
  });
});
