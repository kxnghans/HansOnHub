import { describe, expect, test } from "bun:test";
import { classifyBrowserInternalPage, restartBlockerHint } from "../../../src/browser/internal-page-hints";
import { checkSessionStatus } from "../../../src/browser/page-ops";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";
import type { IPolicyEvaluator } from "../../../src/contracts";

function fixturePage(readUrl: () => string, closed = false) {
  return { isClosed: () => closed, url: readUrl };
}

describe("private browser setup diagnostics", () => {
  test("allowlists only fixed browser-generated setup and error kinds", () => {
    expect(classifyBrowserInternalPage("chrome://intro/?query=private#private"))
      .toBe("browser_onboarding");
    expect(classifyBrowserInternalPage("edge://whats-new/")).toBe("browser_onboarding");
    expect(classifyBrowserInternalPage("chrome-error://chromewebdata/")).toBe("browser_navigation_error");
    for (const url of [
      "chrome://password-manager/",
      "chrome://settings/passwords",
      "chrome://settings/security",
      "chrome://flags",
      "chrome://extensions",
      "chrome://downloads/",
      "chrome://intro/subpage",
      "chrome://operator@intro/",
      "https://intro.example/",
      "chrome-error://chromewebdata-unknown/",
    ]) expect(classifyBrowserInternalPage(url)).toBeNull();
  });

  test("does not read foreign pages and never treats setup as safe to discard", () => {
    const owned = fixturePage(() => { throw new Error("Do not inspect owned tab during restart diagnosis"); });
    const foreign = fixturePage(() => { throw new Error("Do not inspect foreign tab"); });
    const startupBlank = fixturePage(() => "about:blank");
    const startupOnboarding = fixturePage(() => "chrome://intro/?token=not-for-mcp");
    const startupProtected = fixturePage(() => "chrome://password-manager/");
    const unrelatedNewTabPrefix = fixturePage(() => "chrome://newtab-preview/");
    const closed = fixturePage(() => { throw new Error("Do not inspect closed tab"); }, true);

    expect(restartBlockerHint([owned, startupBlank, closed], owned, startupBlank)).toBeNull();
    expect(restartBlockerHint([owned, foreign, startupBlank], owned, startupBlank)).toBe("operator_tab_or_popup");
    expect(restartBlockerHint([owned, startupOnboarding], owned, startupOnboarding)).toBe("browser_onboarding");
    expect(restartBlockerHint([owned, startupOnboarding, foreign], owned, startupOnboarding)).toBe("operator_tab_or_popup");
    expect(restartBlockerHint([owned, startupProtected], owned, startupProtected)).toBe("operator_tab_or_popup");
    expect(restartBlockerHint([owned, unrelatedNewTabPrefix], owned, unrelatedNewTabPrefix)).toBe("operator_tab_or_popup");
  });

  test("session health message describes only the caller's tab, without URL or page data", async () => {
    const policy = {} as IPolicyEvaluator; // Browser-internal pages never enter HTTP(S) evaluation.
    for (const [url, message] of [
      ["chrome-error://chromewebdata/?token=never-emit-me", "Browser navigation error."],
      ["chrome://password-manager/?account=never-emit-me", "No readable site in this tab."],
    ] as const) {
      const response = await checkSessionStatus({
        profileId: "profile-a",
        running: true,
        attached: true,
        tab: { page: fixturePage(() => url) } as OwnedClientTab,
        policy,
        clientId: "client-a",
      });
      expect(response.status).toBe("unknown");
      expect(response.activeOrigin).toBeNull();
      expect(response.activeUrl).toBeNull();
      expect(response.operatorMessage).toStartWith(message);
      expect(JSON.stringify(response)).not.toContain("never-emit-me");
      expect(JSON.stringify(response)).not.toContain("password-manager");
    }
  });
});
