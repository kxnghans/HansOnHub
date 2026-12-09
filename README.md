# HansOnHub

HansOn is a browser session hub for people who want their AI agents to work in websites they have authorized. It gives agents an MCP interface to a dedicated browser while the user controls which profiles, sites, and actions are available.

This repository contains the product and engineering baseline. The first implementation milestone is a local TypeScript/Bun CLI and daemon that proves an authorized browser session can survive daemon restarts and serve a constrained workflow.

- [Product requirements](docs/PRD.md) describes who the product serves and how it could make money.
- [Architecture](docs/architecture.md) maps the planned components, trust boundaries, and stack choices.
- [Delivery checklist](docs/checklist.md) lays out the first working slice and the phases that follow.
- [Open questions](docs/review.md) records what still needs evidence.

HansOnHub is available under the [MIT License](LICENSE).
