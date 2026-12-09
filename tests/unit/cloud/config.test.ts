import { describe, expect, test } from "bun:test";
import { formatCloudStatus } from "../../../src/cli/format";
import {
  buildCloudStatus,
  inspectCloudEnv,
  resolveCloudConfig,
} from "../../../src/cloud/config";
import { HansonError } from "../../../src/contracts/schemas";

describe("cloud config resolution", () => {
  test("returns null in Guest Mode when cloud env vars are unset or blank", () => {
    expect(resolveCloudConfig({})).toBeNull();
    expect(
      resolveCloudConfig({
        HANSON_SUPABASE_URL: "   ",
        HANSON_SUPABASE_ANON_KEY: "",
      })
    ).toBeNull();
    expect(inspectCloudEnv({})).toEqual({ state: "guest" });
  });

  test("resolves valid HTTPS and local loopback HTTP configs with defaults", () => {
    const httpsConfig = resolveCloudConfig({
      HANSON_SUPABASE_URL: "https://hansonhub.supabase.co/",
      HANSON_SUPABASE_ANON_KEY: "sb_publishable_test_key_12345",
      HANSON_CLOUD_NODE_ID: "Workstation-01",
      HANSON_CLOUD_ENV: "production",
    });

    expect(httpsConfig).toEqual({
      supabaseUrl: "https://hansonhub.supabase.co",
      supabaseAnonKey: "sb_publishable_test_key_12345",
      nodeId: "workstation-01",
      environment: "production",
    });

    const localConfig = resolveCloudConfig({
      HANSON_SUPABASE_URL: "http://127.0.0.1:54321",
      HANSON_SUPABASE_ANON_KEY: "local_test_anon_key",
    });
    expect(localConfig).toEqual({
      supabaseUrl: "http://127.0.0.1:54321",
      supabaseAnonKey: "local_test_anon_key",
      nodeId: "local-node",
      environment: "development",
    });
  });

  test("rejects invalid URLs, partial env configuration, and invalid identifiers", () => {
    const invalidEnvs: NodeJS.ProcessEnv[] = [
      { HANSON_SUPABASE_URL: "https://hansonhub.supabase.co" },
      { HANSON_SUPABASE_ANON_KEY: "anon_only_without_url" },
      {
        HANSON_SUPABASE_URL: "http://remote.example.com",
        HANSON_SUPABASE_ANON_KEY: "anon_key_1",
      },
      {
        HANSON_SUPABASE_URL: "https://user:pass@hansonhub.supabase.co",
        HANSON_SUPABASE_ANON_KEY: "anon_key_2",
      },
      {
        HANSON_SUPABASE_URL: "https://hansonhub.supabase.co/rest/v1?secret=1",
        HANSON_SUPABASE_ANON_KEY: "anon_key_3",
      },
      {
        HANSON_SUPABASE_URL: "https://hansonhub.supabase.co",
        HANSON_SUPABASE_ANON_KEY: "invalid key with spaces",
      },
      {
        HANSON_SUPABASE_URL: "https://hansonhub.supabase.co",
        HANSON_SUPABASE_ANON_KEY: "anon_key_4",
        HANSON_CLOUD_NODE_ID: "../bad-node",
      },
      {
        HANSON_SUPABASE_URL: "https://hansonhub.supabase.co",
        HANSON_SUPABASE_ANON_KEY: "anon_key_5",
        HANSON_CLOUD_ENV: "invalid-env",
      },
    ];

    for (const env of invalidEnvs) {
      let caught: unknown = null;
      try {
        resolveCloudConfig(env);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HansonError);
      expect((caught as HansonError).code).toBe("VALIDATION_ERROR");
    }
  });

  test("never leaks supabaseAnonKey in buildCloudStatus or formatted CLI output", () => {
    const anonKeySentinel = "sb_publishable_SUPER_SECRET_ANON_KEY_987654";
    const config = resolveCloudConfig({
      HANSON_SUPABASE_URL: "https://hansonhub.supabase.co",
      HANSON_SUPABASE_ANON_KEY: anonKeySentinel,
      HANSON_CLOUD_NODE_ID: "node-alpha",
    });

    const status = buildCloudStatus(config, {
      reachable: false,
      latencyMs: 42,
      lastError: `Authorization: Bearer ${anonKeySentinel}`,
    });

    const jsonOutput = formatCloudStatus(status, true);
    const humanOutput = formatCloudStatus(status, false);

    expect(status.mode).toBe("connected");
    expect(status.anonKeyConfigured).toBe(true);
    expect(jsonOutput).not.toContain(anonKeySentinel);
    expect(humanOutput).not.toContain(anonKeySentinel);
  });
});
