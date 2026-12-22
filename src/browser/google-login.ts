import type { Page } from "playwright-core";

type Step = "identifier" | "password" | "challenge" | "different-account" | "verified" |
  "missing-field" | "missing-account" | "missing-button" | "unsafe-form" | "missing-form" | "rejected" | "waiting" | "submitted" | "chooser" | "unexpected-origin";

// Evaluated only on the main document. Recheck identity, form destinations and
// challenge indicators in the same turn as submission, including after vault I/O.
function googleStep(doc: Document, args: { email: string; submit?: Step; password?: string }): Step {
  const { origin, pathname } = doc.location;
  const visible = (element: Element) => element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden";
  const find = (selector: string) => Array.from(doc.querySelectorAll<HTMLElement>(selector)).filter(visible);
  const canonical = (value: string) => value.toLowerCase().replace(/^([^@]+)@gmail\.com$/, (_, user: string) =>
    user.replace(/\./g, "") + "@gmail.com");
  const matches = (value: string) => canonical(value) === canonical(args.email);
  if (origin === "https://myaccount.google.com") {
    const label = find('a[aria-label*="@"],button[aria-label*="@"]')[0]?.getAttribute("aria-label") ?? "";
    const identity = label.match(/[\w.+-]+@[\w.-]+\.[a-z]+/i)?.[0];
    return identity ? matches(identity) ? "verified" : "different-account" : "waiting";
  }
  if (origin !== "https://accounts.google.com") return "unexpected-origin";
  if (/\/challenge\/(?!pwd(?:\/|$))|\/denied|\/rejected|\/speedbump|\/consent/.test(pathname) ||
    find('iframe[src*="captcha"],[data-sitekey],input[autocomplete="one-time-code"],#captchaimg').length)
    return "challenge";
  if (find('input[aria-invalid="true"]').length) return "rejected";
  const passwordFields = find('input[type="password"][name="Passwd"]');
  const isPassword = passwordFields.length === 1;
  const fields = isPassword ? passwordFields : find('input#identifierId');
  const field = fields[0];
  if (!(field instanceof HTMLInputElement) || fields.length !== 1 || field.disabled || field.readOnly) {
    return find("[data-identifier]").length ? "chooser" : "missing-field";
  }
  if (isPassword) {
    // Google uses either a static identifier or an account chip on its password view.
    // Ignore page copy and email suggestions. All visible identity markers must agree.
    const chips = find('#profileIdentifier, #displayIdentifier, [data-email], [data-identifier], [role="link"], [role="button"], button, header');
    const accounts = chips.flatMap(el => [
      el.getAttribute("data-email"), el.getAttribute("data-identifier"),
      el.getAttribute("aria-label"), el.innerText,
    ].flatMap(value => value?.match(/[\w.+-]+@[\w.-]+\.[a-z]+/ig) ?? []));
    if (!accounts.length) return "missing-account";
    if (!accounts.every(matches)) return "different-account";
    if (field.value) return "waiting";
  } else if (field.value && !matches(field.value)) return "different-account";
  const step = isPassword ? "password" : "identifier";
  const buttons = find(isPassword ? "#passwordNext button,button#passwordNext" : "#identifierNext button,button#identifierNext");
  const button = buttons[0];
  if (!button || buttons.length !== 1 || button.matches(':disabled,[aria-disabled="true"]')) return "missing-button";
  // Google can render its identifier and password screens as JS-only steps.
  // A form-less password control is accepted only on the dedicated password challenge.
  if (!field.form && isPassword && !/\/challenge\/pwd\/?$/.test(pathname)) return "missing-form";
  if ((field.form && new URL(field.form.action, doc.baseURI).origin !== origin) ||
      (button instanceof HTMLButtonElement && button.form && button.form !== field.form) ||
      (button.hasAttribute("formaction") && new URL(button.getAttribute("formaction")!, doc.baseURI).origin !== origin))
    return "unsafe-form";
  if (args.submit !== step || (isPassword && !args.password)) return step;
  field.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) return "waiting";
  setter.call(field, isPassword ? args.password! : args.email);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
  return "submitted";
}

export async function signInGoogle(page: Page, email: string, verifyOnly: boolean,
  read: () => Promise<string | undefined>, options?: { skipNavigate?: boolean }) {
  const attempted = new Set<Step>();
  try {
    if (!verifyOnly && !options?.skipNavigate) {
      await page.goto("https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F",
        { waitUntil: "domcontentloaded", timeout: 25000 });
    }
    let lastStep: Step = "waiting";
    const deadline = Date.now() + (verifyOnly ? 3000 : 45000);
    while (Date.now() < deadline && !page.isClosed()) {
      const doc = await page.evaluateHandle(() => document).catch(() => null);
      if (!doc) { await page.waitForTimeout(300); continue; }
      try {
        const args = { email };
        const step = await doc.evaluate(googleStep, args).catch(() => "waiting" as const);
        lastStep = step;
        if (step === "verified" || step === "challenge" || step === "different-account" ||
            step === "unexpected-origin" || step === "rejected" || step === "chooser") return step;
        if (step === "password" || step === "identifier") {
          if (verifyOnly) return step;
          if (!attempted.has(step)) {
            attempted.add(step);
            // A navigation destroys this handle. A new page cannot receive the password.
            const password = step === "password" ? await read() : undefined;
            if (step === "password" && !password) return "vault-unavailable";
            const result = await doc.evaluate(googleStep, { ...args, submit: step, password });
            if (result !== "submitted") return "manual";
            // Keep the click bound to the same document and visible button checked by googleStep.
            const target = await doc.evaluateHandle((document, step) => {
              const selector = step === "password"
                ? "#passwordNext button,button#passwordNext"
                : "#identifierNext button,button#identifierNext";
              return Array.from(document.querySelectorAll(selector)).find(
                (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden"
              ) ?? null;
            }, step);
            const button = target.asElement();
            if (!button) return "missing-button";
            try { await button.click({ timeout: 5000 }); } finally { await target.dispose().catch(() => {}); }
          }
        }
      } finally {
        await doc.dispose().catch(() => {});
      }
      await page.waitForTimeout(350);
    }
    if (attempted.has("password")) return "check-sign-in";
    if (lastStep !== "waiting" && lastStep !== "identifier") return lastStep;
    return attempted.has("identifier") ? "check-identifier" : "unrecognized-form";
  } catch {
    return "manual";
  }
}
