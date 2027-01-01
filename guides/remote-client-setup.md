# Connect a remote AI client to HansOnHub

Check the environment on your Portal account card first. [Stable](https://hansonhub.dev/portal/) and [Beta](https://beta.hansonhub.dev/portal/) have separate device and client lists, even with the same email. An offline device stays paired. Start HansOnHub on that device to reconnect it.

On a new browser host, copy the command from **Account & Devices → Devices** and follow the prompts to start the daemon. Pairing again replaces the host’s existing connection.

```bash
npx @hansonhub/cli login
```

For Beta, run `npx @hansonhub/cli@beta login --console-url https://beta.hansonhub.dev` and connect your client to `https://beta-relay.hansonhub.dev/mcp`.

Pairing uses an RFC 8628 device code (`hansonhub pair` for headless setup). The node stores a revocable pairing token in the OS keychain and rotates it near expiration, opening an outbound Relay WebSocket and syncing only non-secret status, policy, and approval metadata.

Open the [Control Portal](https://hansonhub.dev/portal/) to confirm your device is online. The examples below point your client at `https://relay.hansonhub.dev/mcp` (remote clients cannot reach `127.0.0.1:4321` directly).

## Choose your client

Start with **Claude Code**, **Cursor**, or **Codex** (or copy the generic MCP JSON config below). **T3 Code** and **Executor** use the same Relay endpoint.

| Client | Setup | Finish the connection |
| --- | --- | --- |
| Claude Code | Run `claude mcp add --transport http hansonhub https://relay.hansonhub.dev/mcp` in the project that should have access (add `--scope user` to share across projects). | Run `/mcp`, pick **hansonhub**, and approve sign-in in your browser. [Claude Code MCP docs](https://code.claude.com/docs/en/mcp). |
| Cursor | [Open MCP installer](https://cursor.com/install-mcp?config=eyJ1cmwiOiJodHRwczovL3JlbGF5LmhhbnNvbmh1Yi5kZXYvbWNwIn0%3D&name=hansonhub) or add the JSON snippet below to your MCP config. | Review the prompt, connect from Cursor's MCP settings, and complete HansOnHub sign-in in your browser. |
| Codex | Add `[mcp_servers.hansonhub]` with `url = "https://relay.hansonhub.dev/mcp"` to your Codex config. | Authenticate when Codex connects to the server and select your device on the consent screen. |
| T3 Code | In **Settings > Tools**, add an MCP server named **hansonhub** with `https://relay.hansonhub.dev/mcp` (use project scope when possible). [T3 Code MCP docs](https://t3.codes/docs/tools). | Sign in when prompted. Verify that your active agent supports remote HTTP MCP servers or routes through T3 Code's MCP gateway. |
| Executor | In **Apps > Add app > From an MCP server**, import `https://relay.hansonhub.dev/mcp` as **HansOnHub**. [Executor import docs](https://executor.sh/docs/apps/add). | Connect the imported app's account and complete browser consent. |

For other clients with compatible Streamable HTTP and OAuth 2.1 support, use `https://relay.hansonhub.dev/mcp` and complete consent on `https://hansonhub.dev/portal/oauth`.

Generic MCP JSON config (merge only the `hansonhub` entry into your existing file):

```json
{
  "mcpServers": {
    "hansonhub": {
      "url": "https://relay.hansonhub.dev/mcp"
    }
  }
}
```

The Cursor link encodes only the public Relay URL; it never signs you in, selects a device, or grants permissions. Never share daemon bearer tokens, pairing secrets, or credentials.

## Verify and test revocation

1. On the consent screen (`https://hansonhub.dev/portal/oauth`), verify the host is `hansonhub.dev`, choose your device, and approve.
2. Select a non-protected browser profile and verify a harmless read on a test site.
3. In the [Control Portal](https://hansonhub.dev/portal/) under **Account & Devices > Clients**, revoke the test client and confirm its next tool call is denied without reconnecting.

Clients that cache MCP tool lists may need a refresh or reconnect after capability changes. HansOn Relay sends `notifications/tools/list_changed` for eligible sessions; refresh or reconnect manually when a client lacks push support.

[Back to User Guide](README.md)
