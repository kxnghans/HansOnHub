import { expect, test } from "bun:test";
import type { McpDiagnosticsContext } from "../../../src/server/mcp-tools";
import { summarizeNodeHealth } from "../../../src/server/node-health";

test("node health reports fixed states and ignores raw errors and scoped audit rows", () => {
  const hints: McpDiagnosticsContext = {
    nodeId: "private-node", startedAt: "untrusted-clock",
    relayStatus: {
      enabled: true, state: "disconnected", relayOrigin: "https://operator.example.test", nodeId: "private-node",
      remoteMcpUrl: "https://operator.example.test/mcp", lastConnectedAt: null, lastError: "private error",
    },
    cloudSync: { enabled: true, running: true, nodeId: "private-node", lastSyncedAt: null,
      lastError: "private failure", syncGap: false, syncGapHint: "private context" },
  };
  const health = summarizeNodeHealth(hints, [
    { clientId: "different-client", profileId: null, origin: null, action: "daemon.autoupdate.restart" },
    { clientId: null, profileId: null, origin: null, action: "free-form activity private message" },
    { clientId: null, profileId: null, origin: null, action: "daemon.watchdog.restart" },
  ]);
  expect(health).toEqual({ relay: "disconnected", cloudSync: "degraded", latestMaintenance: "idle_memory_recycle" });
  expect(summarizeNodeHealth(undefined, [])).toEqual({ relay: "unknown", cloudSync: "unknown", latestMaintenance: null });
});
