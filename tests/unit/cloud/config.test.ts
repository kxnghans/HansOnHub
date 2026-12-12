import { describe, expect, test } from "bun:test";
import { formatCloudStatus } from "../../../src/cli/format";
import {
  buildCloudStatus,
  inspectCloudEnv,
  resolveCloudConfig,
} from "../../../src/cloud/config";
import { HansonError } from "../../../src/contracts/schemas";

function buildFakeJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>): string =>
    Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.signature_segment_123456`;
}

describe("cloud config resolution", () => {
  test("returns null in Guest Mode when cloud env vars are unset or blank", () => {
    expect(resolveCloudConfig({})).toBeNull();
    expect(
      resolveCloudConfig({
        HANSONHUB_SUPABASE_URL: "   ",
        HANSONHUB_SUPABASE_ANON_KEY: "",
      })
    ).toBeNull();
    expect(inspectCloudEnv({})).toEqual({ state: "guest" });
  });

  test("resolves valid publishable keys and legacy anon JWTs without colliding default node IDs", () => {
    const httpsConfig = resolveCloudConfig({
      HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co/",
      HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_test_key_12345",
      HANSONHUB_CLOUD_NODE_ID: "Workstation-01",
      HANSONHUB_CLOUD_ENV: "production",
    });

    expect(httpsConfig).toEqual({
      supabaseUrl: "https://hansonhub.supabase.co",
      supabaseAnonKey: "sb_publishable_test_key_12345",
      nodeId: "workstation-01",
      environment: "production",
    });

    const legacyAnonJwt = buildFakeJwt({ iss: "supabase", role: "anon", ref: "local" });
    const localConfig = resolveCloudConfig({
      HANSONHUB_SUPABASE_URL: "http://127.0.0.1:54321",
      HANSONHUB_SUPABASE_ANON_KEY: legacyAnonJwt,
    });
    expect(localConfig).toEqual({
      supabaseUrl: "http://127.0.0.1:54321",
      supabaseAnonKey: legacyAnonJwt,
      nodeId: null,
      environment: "development",
    });

    const qaConfig = resolveCloudConfig({
      HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
      HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_qa_key_12345",
      HANSONHUB_CLOUD_ENV: "qa",
    });
    expect(qaConfig).toEqual({
      supabaseUrl: "https://hansonhub.supabase.co",
      supabaseAnonKey: "sb_publishable_qa_key_12345",
      nodeId: null,
      environment: "qa",
    });
  });

  test("rejects privileged Supabase keys, invalid URLs, partial configs, and invalid identifiers without leaking secrets", () => {
    const secretKey = "sb_secret_PRIVILEGED_DO_NOT_USE_998877";
    const serviceRoleJwt = buildFakeJwt({ iss: "supabase", role: "service_role", ref: "prod" });
    const adminJwt = buildFakeJwt({ iss: "supabase", role: "supabase_admin", ref: "prod" });
    const personalAccessToken = "sbp_1234567890abcdef1234567890";

    const invalidEnvs: Array<{ env: NodeJS.ProcessEnv; secretToNeverLeak?: string }> = [
      { env: { HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co" } },
      { env: { HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_only_without_url" } },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: secretKey,
        },
        secretToNeverLeak: secretKey,
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: serviceRoleJwt,
        },
        secretToNeverLeak: serviceRoleJwt,
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: adminJwt,
        },
        secretToNeverLeak: adminJwt,
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: personalAccessToken,
        },
        secretToNeverLeak: personalAccessToken,
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: "arbitrary_non_publishable_key",
        },
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "http://remote.example.com",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_valid_1",
        },
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://user:pass@hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_valid_2",
        },
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co/rest/v1?secret=1",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_valid_3",
        },
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_invalid key with spaces",
        },
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_valid_4",
          HANSONHUB_CLOUD_NODE_ID: "../bad-node",
        },
      },
      {
        env: {
          HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_valid_5",
          HANSONHUB_CLOUD_ENV: "invalid-env",
        },
      },
    ];

    for (const item of invalidEnvs) {
      let caught: unknown = null;
      try {
        resolveCloudConfig(item.env);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HansonError);
      expect((caught as HansonError).code).toBe("VALIDATION_ERROR");
      if (item.secretToNeverLeak) {
        expect((caught as Error).message).not.toContain(item.secretToNeverLeak);
      }
    }
  });

  test("never leaks supabaseAnonKey in buildCloudStatus or formatted CLI output and avoids em dashes", () => {
    const anonKeySentinel = "sb_publishable_SUPER_SECRET_ANON_KEY_987654";
    const config = resolveCloudConfig({
      HANSONHUB_SUPABASE_URL: "https://hansonhub.supabase.co",
      HANSONHUB_SUPABASE_ANON_KEY: anonKeySentinel,
      HANSONHUB_CLOUD_NODE_ID: "node-alpha",
    });

    const status = buildCloudStatus(config, {
      reachable: false,
      latencyMs: 42,
      lastError: `Authorization: Bearer ${anonKeySentinel}`,
    });

    const jsonOutput = formatCloudStatus(status, true);
    const humanOutput = formatCloudStatus(status, false);
    const guestHuman = formatCloudStatus(buildCloudStatus(null), false);

    expect(status.mode).toBe("connected");
    expect(status.anonKeyConfigured).toBe(true);
    expect(jsonOutput).not.toContain(anonKeySentinel);
    expect(humanOutput).not.toContain(anonKeySentinel);
    expect(humanOutput).not.toContain("\u2014");
    expect(guestHuman).not.toContain("\u2014");
  });
});
