# T3 Code setup guide

Connect HansOnHub to T3 Code so your coding agents can reuse signed-in browser sessions, capture screenshots, and request one-click approvals while cookies stay on your device.

## 1. Install the HansOnHub CLI and agent skill

Start the local daemon and provision a default browser profile and client:

```bash
npx @hansonhub/cli@beta init --auto
```

Install the HansOnHub skill so agents know the MCP tools, local vault flow, and approval handoffs:

```bash
npx skills add kxnghans/HansOnHub
```

## 2. Connect HansOnHub in T3 Code

Pick the transport that fits your setup:

### Option A: Local Streamable HTTP (same device, offline)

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

### Option B: Remote OAuth 2.1 via HansOn Relay

Pair your device once:

```bash
hansonhub login
hansonhub up
```

Then follow the [T3 Code row in the remote client setup guide](remote-client-setup.md#choose-your-client) to add `https://relay.hansonhub.dev/mcp` and approve the consent screen on `https://hansonhub.dev/portal/oauth`.

## 3. Verify policies and sign-in

Open the local Control Portal (`http://127.0.0.1:4321`) or hosted [Control Portal](https://hansonhub.dev/portal/), sign in to your target site in Chromium, and check your profile and site policies (or enable Strict Mode if you want per-origin allowlisting).

Run diagnostics any time with:

```bash
npx @hansonhub/cli@beta doctor --fix
```

[Back to User Guide](README.md)
