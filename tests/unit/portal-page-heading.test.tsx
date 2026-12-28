import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { PageHeading, PageRefreshContext } from "../../portal/src/components/PageHeading";

describe("Portal page heading refresh", () => {
  const render = (refreshing: boolean) => renderToStaticMarkup(
    createElement(
      PageRefreshContext.Provider,
      { value: { refreshing, onRefresh: () => {} } },
      createElement(PageHeading, { title: "Account & Devices" }),
    ),
  );

  test("keeps one heading and an adjacent icon-only button with a page-specific name", () => {
    const html = render(false);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('page-head--sticky');
    expect(html).toContain('aria-label="Refresh Account &amp; Devices"');
    expect(html).toMatch(/<button[^>]*><svg[^>]*aria-hidden="true"/);
    expect(html).toContain('aria-disabled="false"');
  });

  test("exposes busy state without dropping the button from the tab sequence", () => {
    const html = render(true);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('class="is-spinning"');
    expect(html).not.toContain(' disabled=""');
  });
});
