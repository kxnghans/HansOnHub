# HansOnHub user guide

## What you can do today

HansOnHub is in the planning stage. The public repository contains documentation. You can follow [GitHub Releases](https://github.com/kxnghans/HansOnHub/releases) for the first download and setup instructions, or [share a workflow](#share-a-workflow) to help shape it.

## How the first version is meant to work

The first milestone is a read-only workflow for one approved site on your computer. The plan includes guest setup without a HansOnHub account.

1. You sign in to a site you’re authorized to use in a dedicated browser profile on your computer.
2. You connect your AI assistant through a compatible Model Context Protocol (MCP) client and choose which site it can read. MCP is how the assistant asks HansOnHub for page information.
3. You ask a question about the page, such as whether an export has finished. The assistant receives the page information you’ve allowed it to read. HansOnHub should block requests to other sites.

The first milestone will test whether a session can still serve a read after HansOnHub restarts. If the website itself signs you out, the planned flow asks you to sign back in. The computer running the browser needs to be awake for local access.

## Who sees your data

In the local design, the dedicated browser profile stays on your computer. Your assistant receives the approved page data, so choose a site and an assistant you’re comfortable sharing that information with. You enter passwords or complete sign-in prompts directly in the browser.

## What comes later

Supported operating systems and clients will be listed with setup instructions once they’ve been tested. Connecting from another machine, approving changes to a site, and using a hosted browser are later milestones. [Delivery checklist](../docs/checklist.md)

## Share a workflow

Tell us what you want your assistant to read, how you get that information today, and where the current process breaks down. Give a generic example, such as “I check a vendor portal every morning to see whether a report is ready,” and keep account details out of the report. [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new)

[Back to HansOnHub](../README.md)
