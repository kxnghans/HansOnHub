# Connect a remote AI client to HansOnHub

You do not need a source checkout to connect a remote MCP client. Start with the published CLI on the device that owns your browser profiles:

```bash
npx @hansonhub/cli@beta login
npx @hansonhub/cli@beta up
```

Open the [Control Portal](https://hansonhub.dev/portal/) to confirm your device is online. The examples below point your client at the public HansOn Relay endpoint, `https://relay.hansonhub.dev/mcp` (remote clients cannot reach your local `127.0.0.1:4321` address directly).

## Choose your client

| Client | Setup | Finish the connection |
| --- | --- | --- |
| Claude Code | Run `claude mcp add --transport http hansonhub https://relay.hansonhub.dev/mcp` in the project that should have access (add `--scope user` to share across projects). | Run `/mcp`, pick **hansonhub**, and approve sign-in in your browser. [Claude Code MCP docs](https://code.claude.com/docs/en/mcp). |
| Cursor | [Open MCP installer](https://cursor.com/install-mcp?config=eyJ1cmwiOiJodHRwczovL3JlbGF5LmhhbnNvbmh1Yi5kZXYvbWNwIn0%3D&name=hansonhub) or add the JSON snippet below to your MCP config. | Review the prompt, connect from Cursor's MCP settings, and complete HansOnHub sign-in in your browser. |
| T3 Code | In **Settings > Tools**, add an MCP server named **hansonhub** with `https://relay.hansonhub.dev/mcp` (use project scope when possible). [T3 Code MCP docs](https://t3.codes/docs/tools). | Sign in when prompted. Verify that your active agent supports remote HTTP MCP servers or routes through T3 Code's MCP gateway. |
| Codex | Add `[mcp_servers.hansonhub]` with `url = "https://relay.hansonhub.dev/mcp"` to your Codex config. | Authenticate when Codex connects to the server and select your device on the consent screen. |
| Executor | In **Apps > Add app > From an MCP server**, import `https://relay.hansonhub.dev/mcp` as **HansOnHub**. [Executor import docs](https://executor.sh/docs/apps/add). | Connect the imported app's account and complete browser consent. |

Any other OAuth 2.1 MCP client works the same way: point it at `https://relay.hansonhub.dev/mcp` and complete consent on `https://hansonhub.dev/portal/oauth`.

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

The Cursor installer link encodes only the public relay URL. Installing config adds the server entry; it never signs you in, picks a device, or grants site permissions. Never paste a daemon bearer token, pairing secret, or credential into a shared link or issue.

## Verify and test revocation

1. On the consent screen (`https://hansonhub.dev/portal/oauth`), verify the host is `hansonhub.dev`, choose your device, and approve.
2. Select a non-protected browser profile and verify a harmless read on a test site.
3. In the [Control Portal](https://hansonhub.dev/portal/) under **Account & Devices > Clients**, revoke the test client and confirm its next tool call is denied without reconnecting.

Clients that cache MCP tool lists may require a refresh or reconnect after capability changes. The relay's experimental stateful `notifications/tools/list_changed` path is off by default.

[Back to User Guide](README.md)
