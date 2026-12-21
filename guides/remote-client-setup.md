# Connect a remote AI client to HansOnHub

No repository access is needed. Start with the published beta CLI on the machine that owns the browser profile:

```bash
npx @hansonhub/cli@beta login
npx @hansonhub/cli@beta up
```

Open the [Control Portal](https://hansonhub.dev/portal/) to verify the device is online. These examples all configure the public HansOnHub Relay at `https://relay.hansonhub.dev/mcp`. A client running elsewhere cannot use your PC's loopback URL. This is the server URL, not the authorization screen or Executor’s own MCP endpoint.

## Choose your client

| Client | Setup | Finish the connection |
| --- | --- | --- |
| Cursor | [Open MCP installer](https://cursor.com/install-mcp?config=eyJ1cmwiOiJodHRwczovL3JlbGF5LmhhbnNvbmh1Yi5kZXYvbWNwIn0%3D&name=hansonhub) or add the JSON below to your personal MCP config. | Review the install prompt. Connect through Cursor's MCP settings and approve the HansOnHub sign-in in your browser. |
| Claude Code | Run `claude mcp add --transport http hansonhub https://relay.hansonhub.dev/mcp` in the project that should have access. Add `--scope user` if you explicitly want it across your projects. | In Claude Code, open `/mcp`, select **hansonhub**, and authenticate. [Claude Code MCP docs](https://code.claude.com/docs/en/mcp). |
| T3 Code | In **Settings → Tools**, add an MCP server named **hansonhub** with the URL above. Use project-only scope where possible. See [T3 Code's MCP setup](https://t3.codes/docs/tools). | Sign in for that server when T3 Code prompts. Check that your selected agent supports URL servers or use T3 Code’s MCP gateway where required by that agent. |
| Executor | In **Apps → Add app → From an MCP server**, import the URL above as **HansOnHub**. [Executor import docs](https://executor.sh/docs/apps/add). | Use the imported app’s account connection and complete the browser consent. This is a supported import path, not a claim that a public HansOnHub listing is available. |

Cursor manual fallback (merge only the `hansonhub` entry into your existing MCP configuration):

```json
{
  "mcpServers": {
    "hansonhub": {
      "url": "https://relay.hansonhub.dev/mcp"
    }
  }
}
```

The Cursor installer URL encodes only that public server URL. Install adds configuration; it does not sign you in, assign a device, or grant profile/site permissions. Never paste a daemon bearer, pairing secret, callback URL, or credential into a shared link or issue.

## Verify, then revoke

At the HansOnHub consent screen, check the site is `hansonhub.dev`, choose your intended device, and review before approving. Select one non-protected test profile, grant a public test site exact-origin read access, and verify a harmless read. Keep writes blocked during the test. In [Control Portal](https://hansonhub.dev/portal/) → **Account & Devices → Clients**, revoke the test client and check that its next call is denied without reconnecting it. Remove the test grant after verification.

Install syntax and link formatting are documented; working OAuth, a fresh read and revocation need proof for each target app/version before making a cross-client launch claim. A client that caches tools may need to re-list them or reconnect; hosted automatic catalog refresh is not a setup promise. The Relay’s experimental stateful MCP notification path is disabled by default. Only claim it for a verified client/version that receives `notifications/tools/list_changed` and re-lists successfully.

[Back to User Guide](README.md)
