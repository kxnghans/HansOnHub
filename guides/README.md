# HansOnHub user guide

## Current status

The Phase 1 local gateway runs from source on Windows with Bun and a local Chromium, Chrome, or Edge installation. Prebuilt installers for macOS, Linux, and Windows are not published yet; follow [GitHub Releases](https://github.com/kxnghans/HansOnHub/releases) for packaged downloads or run from source using the commands below. Optional Phase 2 Supabase control-plane variables live in [.env.example](../.env.example) and can be checked with `bun run cli cloud status`, while Guest Mode stays offline by default.

## How local guest mode works

Guest mode runs entirely on your computer with no HansOnHub account required:

1. Start the local gateway with `bun run cli up`. This launches the loopback daemon (`127.0.0.1:4321`), sets up a default browser profile and MCP client token, and prints the local Guest Dashboard link.
2. Launch your dedicated browser profile from the dashboard (or `bun run cli profile launch default`) and sign in to the website directly in Chromium.
3. Grant your MCP client access to that exact site origin (read-only by default, or approval-gated writes).
4. Connect your AI assistant using the printed Streamable HTTP (`http://127.0.0.1:4321/mcp`) or stdio (`hanson mcp --client <id>`) configuration.

HansOnHub blocks navigations, redirects, iframes, popups, and WebSockets to any origin you have not explicitly granted. Agent tabs cannot start web workers or downloads. Detached Chromium sessions stay alive if the local daemon restarts and reattach automatically; the assistant's own tabs close when the daemon stops. If the website signs you out, `session_status` reports `needs_reauth` so you can sign back in directly in the browser.

Read-only access blocks clicks and typing, though loading a page or following a link can still trigger changes on a site that mutates data on GET requests. Grant read access only to sites you trust with that behavior.

## Who sees your data

- Your dedicated browser profile and session cookies stay on your local disk under `HANSON_HOME` (default `%LOCALAPPDATA%\HansOnHub` on Windows). Because the detached browser exposes an unauthenticated loopback debugging port so HansOnHub can reattach after restarts, any local process on the machine that can reach `127.0.0.1` (including other OS users on a shared computer) can control that browser. Run Phase 1 on a single-user workstation.
- Your assistant receives only the bounded page text, accessibility snapshot, or screenshot from approved origins. Choose a site and assistant you trust with that page data.
- Local SQLite stores only profile metadata, hashed client tokens, origin policies, write approvals, settings (telemetry defaults to off), and minimal audit logs without URL paths, query strings, cookies, or page bodies. You can inspect, export as JSON, or wipe all local guest data from the dashboard's Data and Privacy tab.
- Guest Mode makes zero outbound cloud calls. When optional Supabase sync variables are configured, only sanitized metadata and canonical origins leave the machine; see the [data boundary](../docs/architecture.md#data-and-permissions).

## What comes later

Packaged cross-platform releases, Tailscale dogfooding, Cloudflare remote relay routing, the signed-in hosted web dashboard, and team workflows are tracked in the [delivery checklist](../docs/checklist.md).

## Share a workflow

Tell us what site workflow you want your assistant to check and where manual steps slow you down. Use a generic example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
