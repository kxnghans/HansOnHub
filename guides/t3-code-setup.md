# T3 Code setup guide

Connect HansOnHub to T3 Code so agents can read signed-in sites, capture screenshots, and request one-click write approvals without leaving your local security boundary.

## 1. Install the HansOnHub CLI and agent skill

Run the one-command local initializer:

```bash
npx @hansonhub/cli@beta init --auto
```

Install the canonical HansOnHub skill so agents know the exact 6 MCP tools, read-before-write rules, and `APPROVAL_REQUIRED` handoff flow:

```bash
npx skills add kxnghans/HansOnHub
```

## 2. Connect HansOnHub in T3 Code

Choose whichever transport fits your setup:

### Option A: Local Streamable HTTP (same machine, 100% offline)

Use the URL and one-time `hsn_` bearer token printed by `hansonhub init --auto`:

```json
{
  "mcpServers": {
    "hansonhub": {
      "type": "http",
      "url": "http://127.0.0.1:4321/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_HANSONHUB_TOKEN>"
      }
    }
  }
}
```

### Option B: Remote Universal OAuth 2.1 via HansOn Relay

Pair your workstation once:

```bash
hansonhub login
hansonhub up
```

Then follow the [T3 Code row in the remote client setup guide](remote-client-setup.md#choose-your-client) to add the public Relay URL. Review the consent screen on `https://hansonhub.dev/oauth` and select your node.

## 3. Grant your first site

Newly connected clients start with zero site access. Open the Guest Console (`http://127.0.0.1:4321`) or Control Portal (`https://hansonhub.dev/console`), sign in to your target site in Chromium, and grant read access (with writes set to **Ask**) for that exact origin.

Verify health any time with:

```bash
npx @hansonhub/cli@beta doctor --fix
```

[Back to User Guide](README.md)
