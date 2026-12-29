import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../core/recovery";
import { type AuthEvalTarget, isLiveTrustedAuthFrame, OTP_INPUT_SELECTOR, SPLIT_OTP_INPUT_SELECTOR } from "./trusted-frames";

// Inspect one document and its open shadow roots at a time
// and keep the validated elements (never re-resolve a selector after reading a secret).
async function inspect(target: AuthEvalTarget, origin: string, focus: boolean) {
  const handle = await target.evaluateHandle(args => {
    const { origin, focus } = args;
    if (location.origin !== origin || window.origin !== origin) return null;
    const roots: (Document | ShadowRoot)[] = [document];
    const fields: HTMLInputElement[] = [];
    const buttons: (HTMLInputElement | HTMLButtonElement)[] = [];
    const visible = (el: HTMLElement) => !el.matches(":disabled,[aria-disabled=true]") &&
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1;
    for (const root of roots) {
      const controls = root.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input,button");
      for (let i = 0; i < controls.length; i += 1) {
        const el = controls[i]!;
        if (!visible(el)) continue;
        if (el instanceof HTMLInputElement && !el.readOnly && /^(text|email|tel|password)$/.test(el.type)) {
          fields.push(el);
        } else if (/^(sign in|log in|login|log on|submit)$/i.test((el.getAttribute("aria-label") || el.textContent || el.value).trim())) {
          buttons.push(el);
        }
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const sr = (node as Element).shadowRoot;
        if (sr) roots.push(sr);
      }
    }
    const hostForm = (el: Element): HTMLFormElement | null => {
      let cur: Element | null = el;
      while (cur) {
        if ("form" in cur && (cur as HTMLInputElement).form) return (cur as HTMLInputElement).form;
        const form = cur.closest("form");
        if (form) return form;
        const root = cur.getRootNode();
        cur = root instanceof ShadowRoot ? root.host : null;
      }
      return null;
    };
    const labelledBy = (el: Element) => {
      const ids = (el.getAttribute("aria-labelledby") || "").trim().split(/\s+/).filter(Boolean);
      if (!ids.length) return "";
      const root = el.getRootNode();
      const lookup = root instanceof ShadowRoot || root instanceof Document ? root : document;
      return ids.map(id => lookup.getElementById(id)?.textContent || "").join(" ");
    };
    const label = (input: HTMLInputElement) => {
      const root = input.getRootNode();
      const host = root instanceof ShadowRoot ? root.host : null;
      return [
        input.id, input.name, input.placeholder, input.getAttribute("aria-label"), input.autocomplete,
        labelledBy(input), ...Array.from(input.labels ?? [], l => l.innerText),
        ...(host ? [host.id, host.getAttribute("name"), host.getAttribute("label"),
          host.getAttribute("aria-label"), host.getAttribute("placeholder"), labelledBy(host)] : []),
      ].join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
    };
    const passwords = fields.filter(el => !/new password|confirm|repeat|one time|otp/i.test(label(el)) &&
      (el.type === "password" || (el.autocomplete === "current-password" && /password|passcode/i.test(label(el)))));
    const users = fields.filter(el => el.type !== "password" && !/password|passcode|search|otp|one time|verification/i.test(label(el)) &&
      (el.type === "email" || /\b(?:user\s*(?:name|id)|customer\s*(?:id|number)|login\s*(?:id|name)|online\s*id|email|identifier)\b/i.test(label(el))));
    const user = users[0], pass = passwords[0], button = buttons[0];
    if (focus && user && users.length === 1 && (!pass || !button)) user.focus({ preventScroll: true });
    if (users.length > 1 || passwords.length > 1) return { ambiguous: true } as const;
    if (!users.length || !passwords.length) {
      return fields.some(el => el.getRootNode() !== document) ? { incompleteShadow: true } as const : null;
    }
    const userForm = hostForm(user!), passForm = hostForm(pass!), buttonForm = button ? hostForm(button) : null;
    if (!button || buttons.length !== 1 ||
        userForm !== passForm || buttonForm !== passForm ||
        (passForm && new URL(passForm.action).origin !== origin) ||
        (button.hasAttribute("formaction") && new URL(button.formAction).origin !== origin)) return { ambiguous: true } as const;
    return { user: user!, pass: pass!, button, shadow: pass!.getRootNode() !== document || user!.getRootNode() !== document || button.getRootNode() !== document };
  }, { origin, focus }).catch(() => null);
  if (!handle) return null;
  const match = await handle.evaluate(form => form && {
    shadow: form.shadow, ambiguous: form.ambiguous, incompleteShadow: form.incompleteShadow,
  }).catch(() => null);
  if (!match || match.ambiguous || match.incompleteShadow) {
    await handle.dispose();
    if (match?.incompleteShadow) return "shadow" as const;
    return match?.ambiguous ? "ambiguous" as const : null;
  }
  return {
    target, shadow: match.shadow,
    dispose: () => handle.dispose().catch(() => {}),
    async verificationStillVisible() {
      if ("isDetached" in target && target.isDetached()) return false;
      return target.locator('input[type=password],input[autocomplete=current-password],[data-hansonhub-secret-field="1"],' +
        OTP_INPUT_SELECTOR + "," + SPLIT_OTP_INPUT_SELECTOR).filter({ visible: true }).count()
        .then(count => count > 0, () => true);
    },
    async fill(username: string, password: string, live: () => boolean, submitting: () => void) {
      const valid = async () => live() && await handle.evaluate((form, expected) => {
        if (!form || form.ambiguous || form.incompleteShadow || location.origin !== expected || window.origin !== expected) return false;
        const hostForm = (el: Element): HTMLFormElement | null => {
          let cur: Element | null = el;
          while (cur) {
            if ("form" in cur && (cur as HTMLInputElement).form) return (cur as HTMLInputElement).form;
            const f = cur.closest("form");
            if (f) return f;
            const root = cur.getRootNode();
            cur = root instanceof ShadowRoot ? root.host : null;
          }
          return null;
        };
        const { user, pass, button } = form;
        const userForm = hostForm(user), passForm = hostForm(pass), buttonForm = hostForm(button);
        if (![user, pass, button].every(el => el.isConnected && !el.matches(":disabled,[aria-disabled=true]") &&
              el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) ||
            pass.readOnly || user.readOnly || userForm !== passForm || passForm !== buttonForm ||
            (pass.type !== "password" && pass.autocomplete !== "current-password") ||
            (passForm && new URL(passForm.action).origin !== expected) ||
            (button.hasAttribute("formaction") && new URL(button.formAction).origin !== expected)) return false;
        pass.setAttribute("data-hansonhub-secret-field", "1");
        return true;
      }, origin);
      if (!username || !password || !await valid()) return false;
      const user = (await handle.getProperty("user")).asElement();
      const pass = (await handle.getProperty("pass")).asElement();
      const button = (await handle.getProperty("button")).asElement();
      if (!user || !pass || !button) return false;
      let clicked = false;
      try {
        await user.fill(username, { timeout: 1500 });
        if (!await valid()) return false;
        await pass.fill(password, { timeout: 1500 });
        if (!await valid()) return false;
        submitting();
        await button.click({ timeout: 1500 });
        clicked = true;
        return true;
      } finally {
        if (!clicked) {
          // Clear only our pinned inputs. Never re-query a replacement form after a redirect.
          await handle.evaluate(form => {
            if (form && !form.ambiguous && !form.incompleteShadow) {
              form.user.value = "";
              form.pass.value = "";
            }
          }).catch(() => {});
        }
        await Promise.all([user.dispose(), pass.dispose(), button.dispose()]);
      }
    },
  };
}

export async function discoverCombinedForm(page: Page, origin: string, initial: AuthEvalTarget) {
  let reason: "no-match" | "iframe" | "shadow" | "ambiguous" = "no-match";
  for (const delay of [0, 200, 450]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    assertRequestNotAborted();
    const frames = initial === page ? page.frames().filter(frame => frame !== page.mainFrame() &&
      isLiveTrustedAuthFrame(page, origin, frame, origin)) : [];
    if (frames.length && reason === "no-match") reason = "iframe";
    const targets = [initial, ...frames];
    const forms = (await Promise.all(targets.map(async target => {
      if ("frameElement" in target) {
        const element = await target.frameElement().catch(() => null);
        if (!element) return null;
        const visible = await element.isVisible().catch(() => false);
        await element.dispose();
        if (!visible) return null;
      }
      const result = await inspect(target, origin, delay === 200);
      if (result !== "shadow") return result;
      if (reason !== "ambiguous") reason = "shadow";
      return null;
    }))).filter(form => form !== null);
    if (forms.length === 1 && forms[0] !== "ambiguous") {
      const form = forms[0]!;
      return { form, reason: delay ? "late-render" as const : form.shadow ? "shadow" as const : form.target !== page ? "iframe" as const : "combined" as const };
    }
    if (forms.length) {
      await Promise.all(forms.map(form => form !== "ambiguous" && form.dispose()));
      // A partially mounted form may gain its label or submit button on focus.
      reason = "ambiguous";
    }
  }
  return { form: null, reason };
}
