# HansOnHub

**Give your AI agent access to a site you’ve signed in to, within the limits you set.**

HansOnHub is building a local-first browser session hub for developers whose agents need to read websites without a usable API. Think of a recurring check on an export in a vendor portal. You would sign in through a dedicated browser profile, approve access to the portal, and connect the agent through a Model Context Protocol (MCP) endpoint.

## Why build it?

Playwright can drive a browser, Tailscale can connect your machines, and a password manager can help you sign in. In a DIY setup, you still have to scope each agent’s access, reconnect the browser after a restart, and figure out whether a broken workflow needs a fresh sign-in. Those are the jobs HansOnHub aims to take on.

- The browser keeps its signed-in profile on your machine in local mode. The agent receives the page data its policy allows. Sign-in credentials and cookies stay with the browser host.
- A common MCP interface lets different agent clients read approved pages. You manage setup, permissions, and diagnostics in the CLI or dashboard.
- When a site needs you to sign in again, the design calls for a clear status and a handoff to you. Later milestones add approval for write actions and the option to connect from another machine.

## First milestone

The repo currently contains the product plan and architecture. The first build is a local TypeScript/Bun CLI and daemon, with guest setup that needs no HansOnHub account.

The first demo will use one approved test site and one client with read-only access. The client should be able to read the signed-in page before and after a daemon restart. The daemon should block a request to a second site. [Delivery checklist](docs/checklist.md)

## Help shape the first release

If you already maintain a workflow for a site that requires a browser sign-in, tell us what the agent needs to read, what you use today, and where it breaks. Use a generic description that leaves out account details. [Open an issue](https://github.com/kxnghans/HansOnHub/issues/new)

- [Product requirements](docs/PRD.md)
- [Architecture and data boundaries](docs/architecture.md)
- [Open questions](docs/review.md)

HansOnHub is available under the [MIT License](LICENSE).
