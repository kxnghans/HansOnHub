import { expect, test } from "bun:test";
import { createRelayWorker } from "../../../relay/src/index";
import type { RelayWorkerEnv } from "../../../relay/src/node-relay-do";
import { RELAY_SECRET_HEADER } from "../../../relay/src/protocol";

test("dedicated vault setup route authenticates the owner and forwards only a bounded sealed envelope", async () => {
  let forwards = 0;
  let revoked = false;
  const relay = createRelayWorker({
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth/v1/user") return Response.json({ id: "operator" });
      if (url.pathname === "/rest/v1/nodes") {
        expect(url.searchParams.get("owner_id")).toBe("eq.operator");
        expect(url.searchParams.get("revoked_at")).toBe("is.null");
        return Response.json(revoked ? [] : [{ id: "device", relay_tier: "pro" }]);
      }
      return new Response(null, { status: 404 });
    },
  });
  const decision = { id: "2910adb4-046a-46ec-a172-cffeab61b5c2", decision: "approve" };
  const sealed = "header.wrap.iv.contents.tag";
  const env: RelayWorkerEnv = {
    SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-key",
    NODE_RELAY: {
      idFromName: (name) => name,
      get(id) {
        expect(id).toBe("device");
        return { fetch: async (input, init) => {
          forwards++;
          const req = new Request(input, init);
          expect(req.headers.get("authorization")).toBeNull();
          expect(req.headers.get("x-hansonhub-internal-vault-setup")).toBe("1");
          expect(await req.json()).toEqual(forwards === 1
            ? { profileId: "vault-setup", action: "vault_setup", payload: { sealed } }
            : { profileId: "vault-setup", action: "vault_plugin_decision", payload: decision });
          return Response.json({ complete: true });
        } };
      },
    },
  };
  const submit = (data: unknown, headers: Record<string, string> = {}) => relay.fetch(
    new Request("https://relay.test/nodes/device/vault-setup", {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data),
    }), env,
  );
  const operator = { Authorization: "Bearer test-operator-token" };
  expect((await submit({ sealed })).status).toBe(403);
  expect((await submit({ sealed }, { ...operator, [RELAY_SECRET_HEADER]: "never-a-user-session" })).status).toBe(403);
  expect((await submit({ secret: "plaintext", sealed }, operator)).status).toBe(400);
  expect((await submit({ sealed: "q".repeat(26000) }, operator)).status).toBe(400);
  expect((await submit({ sealed }, operator)).status).toBe(200);
  const review = (data: unknown, headers: Record<string, string> = operator) => relay.fetch(
    new Request("https://relay.test/nodes/device/vault-plugin-decision", {
      method: "POST", headers, body: JSON.stringify(data),
    }), env,
  );
  expect((await review(decision, {})).status).toBe(403);
  expect((await review({ ...decision, endpoint: "untrusted" })).status).toBe(400);
  expect((await review(decision)).status).toBe(200);
  revoked = true;
  expect((await review(decision)).status).toBe(403);
  expect((await submit({ sealed }, operator)).status).toBe(403);
  expect(forwards).toBe(2);
});
