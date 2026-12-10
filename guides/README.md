# HansOnHub user guide

Start with the [Windows quick start](../README.md#quick-start) or check [release status](../docs/checklist.md) and [GitHub Releases](https://github.com/kxnghans/HansOnHub/releases).

## Connect a client

Guest mode runs on your computer with no HansOnHub account:

1. Start the daemon with `bun run cli -- up` and open the printed Guest Console link.
2. Launch a dedicated browser profile and sign in to the website directly in Chromium.
3. Grant your MCP client read access to that exact site origin (or choose **Require approval** if the client needs to write).
4. Copy the Streamable HTTP or stdio config into your AI assistant.

A daemon restart keeps your detached Chromium session open and closes the assistant's tabs. If a site signs you out, `session_status` reports `needs_reauth`; reopen the same profile, sign back in, and retry.

Read-only access blocks clicks and typing. Loading a page can still change data on sites that write on GET requests, so grant read access only to sites you trust with that behavior. For network and frame isolation rules, see the [data boundary](../docs/architecture.md#data-and-permissions).

## Who sees your data

- Cookies and site storage stay in the local profile under `HANSON_HOME` (default `%LOCALAPPDATA%\HansOnHub`). Use a single-user workstation: detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach after restarts, and other local processes or OS users on the machine can reach it.
- Your assistant can receive bounded page text, an accessibility snapshot, or a screenshot from granted origins.
- Use **Data & Privacy** in the Guest Console to inspect, export as JSON, or reset local guest data. See the [data boundary](../docs/architecture.md#data-and-permissions).

## Share a workflow

Describe the site task you want your assistant to check and where manual steps slow you down. Use a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
