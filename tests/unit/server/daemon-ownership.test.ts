import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isHansOnHubDaemonCommand, lockDaemonHome } from "../../../src/server/daemon-ownership";

describe("cross-platform daemon ownership and command matching", () => {
  test("matches source checkout, installed npm CLI, and standalone binary foreground daemon commands", () => {
    const valid = [
      "/Users/dev/.bun/bin/bun /Users/dev/HansOnHub/dist/cli.js start --foreground --port 4321",
      "node /usr/local/lib/node_modules/@hansonhub/cli/dist/cli.js start --foreground --port 4321",
      "/opt/homebrew/bin/node /opt/homebrew/lib/node_modules/@hansonhub/cli/bin/hansonhub.cjs start --foreground --port 4322",
      "/usr/local/bin/hansonhub start --foreground --port 4321",
      "hansonhub start --foreground --port 4321 --relay-url https://relay.hansonhub.dev --node-id node_1",
      "C:\\Program Files\\HansOnHub\\hansonhub.exe start --foreground --port 4321",
    ];
    for (const cmd of valid) {
      expect(isHansOnHubDaemonCommand(cmd)).toBe(true);
    }
  });

  test("rejects unrelated processes, non-foreground commands, and malformed flags", () => {
    const invalid = [
      "node /Users/dev/my-app/server.js start --foreground --port 4321",
      "/usr/local/bin/hansonhub status",
      "/usr/local/bin/hansonhub start --port 4321",
      "/usr/local/bin/hansonhub start --foreground",
      "/usr/local/bin/hansonhub start --foreground --port notanumber",
      "/usr/local/bin/hansonhub start --foreground --port 4321 && rm -rf /",
      "python3 -m http.server 4321",
    ];
    for (const cmd of invalid) {
      expect(isHansOnHubDaemonCommand(cmd)).toBe(false);
    }
  });

  test("lockDaemonHome enforces single-owner exclusivity and releases cleanly on unlock", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-daemon-lock-"));
    try {
      const release = lockDaemonHome(home);
      expect(() => lockDaemonHome(home)).toThrow("Another daemon already owns this HansOnHub home.");
      release();

      const reacquired = lockDaemonHome(home);
      reacquired();
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
