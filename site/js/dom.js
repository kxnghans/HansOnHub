/*
 * Safe DOM builders, clipboard helpers, timestamp formatting, and live-region
 * announcements shared across public views and the Control Portal.
 */

import { icon } from "./icons.js";

let lastAnnouncement = "";

/* Announce status changes to screen readers via the polite #feedback region. */
export function announce(message) {
  const region = document.getElementById("feedback");
  if (!region) {
    return;
  }
  const text = String(message || "").trim();
  if (!text) {
    region.textContent = "";
    lastAnnouncement = "";
    return;
  }
  /* Briefly clear identical consecutive messages so assistive tech re-reads them. */
  if (text === lastAnnouncement) {
    region.textContent = "";
    window.requestAnimationFrame(() => {
      region.textContent = text;
    });
    return;
  }
  lastAnnouncement = text;
  region.textContent = text;
}

/* Safe element factory using createElement and textContent only (zero innerHTML). */
export function el(tag, options, ...children) {
  const node = document.createElement(tag);
  if (options) {
    if (options.className) {
      node.className = options.className;
    }
    if (options.id) {
      node.id = options.id;
    }
    if (options.text !== undefined) {
      node.textContent = String(options.text);
    }
    if (options.attrs) {
      for (const [key, value] of Object.entries(options.attrs)) {
        if (value !== null && value !== undefined && value !== false) {
          node.setAttribute(key, value === true ? "" : String(value));
        }
      }
    }
    if (options.dataset) {
      for (const [key, value] of Object.entries(options.dataset)) {
        if (value !== null && value !== undefined) {
          node.dataset[key] = String(value);
        }
      }
    }
    if (options.on) {
      for (const [eventName, handler] of Object.entries(options.on)) {
        if (typeof handler === "function") {
          node.addEventListener(eventName, handler);
        }
      }
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (Array.isArray(child)) {
      for (const nested of child) {
        if (nested !== null && nested !== undefined && nested !== false) {
          node.append(typeof nested === "string" ? document.createTextNode(nested) : nested);
        }
      }
    } else {
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
  }
  return node;
}

/* Resolve internal hash routes vs external https links safely. */
function isExternalHref(target) {
  return typeof target === "string" && (target.startsWith("https://") || target.startsWith("http://"));
}

/* Button-styled link without decorative trailing unicode arrows. */
export function actionLink(route, label, variant = "", options = {}) {
  const external = isExternalHref(route);
  const attrs = {
    href: external ? route : `#${route}`,
    ...(external ? { target: "_blank", rel: "noopener noreferrer" } : {}),
    ...(options.attrs || {}),
  };
  const className = variant ? `button ${variant}` : "button";
  const leadIcon = options.iconName ? icon(options.iconName, { size: 15 }) : null;
  const trailIcon = external && !options.hideExternalIcon ? icon("externalLink", { size: 14 }) : null;

  return el("a", { className, attrs, dataset: options.dataset }, leadIcon, el("span", { text: label }), trailIcon);
}

/* Inline underlined route or external link paired with an SVG arrowUpRight icon. */
export function textLink(route, label, options = {}) {
  const external = isExternalHref(route);
  const attrs = {
    href: external ? route : `#${route}`,
    ...(external ? { target: "_blank", rel: "noopener noreferrer" } : {}),
    ...(options.attrs || {}),
  };
  const glyph = external ? icon("externalLink", { size: 14 }) : icon("arrowUpRight", { size: 14 });
  return el("a", { className: "text-link", attrs }, el("span", { text: label }), glyph);
}

/* Semantic status pill supporting good, warn, danger, or neutral tones. */
export function badgeEl(label, tone = "", iconName = "") {
  return el(
    "span",
    { className: tone ? `badge ${tone}` : "badge" },
    iconName ? icon(iconName, { size: 13 }) : null,
    el("span", { text: label })
  );
}

/* Structural surface panel with optional heading and child list. */
export function panelEl(title, children = [], className = "", options = {}) {
  const childList = Array.isArray(children) ? children : [children];
  const heading = title
    ? el("h2", { id: options.headingId || undefined, text: title })
    : null;
  return el(
    "section",
    {
      className: className ? `panel ${className}` : "panel",
      attrs: options.attrs,
      dataset: options.dataset,
    },
    heading,
    ...childList
  );
}

/* Compact explanatory panel card with title, muted body, and optional footer link. */
export function cardEl(title, body, footerLink = null, className = "") {
  const bodyNode = typeof body === "string" ? el("p", { className: "muted", text: body }) : body;
  return panelEl(title, [bodyNode, footerLink || null], className);
}

/* Ordered or unordered list builder accepting strings or pre-built nodes. */
export function listEl(tag, items, className = "") {
  return el(
    tag,
    className ? { className } : null,
    items.map((item) => (typeof item === "string" ? el("li", { text: item }) : el("li", null, item)))
  );
}

/* Two-column definition list for structured metadata and specifications. */
export function factsEl(pairs, className = "") {
  return el(
    "dl",
    { className: className ? `key-values ${className}` : "key-values" },
    pairs.map(([term, value]) =>
      el("div", null, el("dt", { text: term }), el("dd", null, value))
    )
  );
}

/* Horizontal request-path sequence separated by SVG chevronRight icons. */
export function flowEl(labels) {
  const children = [];
  labels.forEach((label, index) => {
    if (index > 0) {
      children.push(icon("chevronRight", { size: 14, className: "flow-sep" }));
    }
    children.push(el("b", { text: label }));
  });
  return el("div", { className: "flow" }, children);
}

/* Standardized page header with quiet optional kicker, H1, and constrained lede. */
export function introEl(title, description = "", category = "") {
  return el(
    "div",
    { className: "page-intro", dataset: { scEnter: "true" } },
    category ? el("p", { className: "eyebrow", text: category }) : null,
    el("h1", { text: title }),
    description ? el("p", { className: "lede", text: description }) : null
  );
}

/* Accessible toggle group backed by aria-pressed and a configurable data attribute. */
export function segmentedEl(ariaLabel, items, activeKey, dataAttrName) {
  return el(
    "div",
    {
      className: "segmented",
      attrs: { role: "group", "aria-label": ariaLabel },
    },
    items.map(([key, label, iconName]) =>
      el(
        "button",
        {
          attrs: {
            type: "button",
            "aria-pressed": activeKey === key ? "true" : "false",
          },
          dataset: { [dataAttrName]: key },
        },
        iconName ? icon(iconName, { size: 14 }) : null,
        el("span", { text: label })
      )
    )
  );
}

/* Update a copy button's icon and label cleanly without losing child SVG structure. */
function setCopyButtonState(button, iconName, labelText) {
  button.replaceChildren(icon(iconName, { size: 14 }), el("span", { text: labelText }));
}

/* Copy text with keyboard-selection fallback when navigator.clipboard is unavailable. */
export async function copyText(text, button = null) {
  const value = String(text ?? "");
  const restoreLabel = button?.dataset?.copyLabel || "Copy";
  try {
    await navigator.clipboard.writeText(value);
    announce("Copied to clipboard.");
    if (button) {
      setCopyButtonState(button, "check", "Copied");
      window.setTimeout(() => {
        if (button.isConnected) {
          setCopyButtonState(button, "copy", restoreLabel);
        }
      }, 1400);
    }
    return true;
  } catch {
    const container = button?.closest(".terminal, .agent-prompt-card, .oauth-url-card, .code-block");
    const code = container?.querySelector("code");
    if (code) {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
    announce("Selected snippet. Press Ctrl+C or Cmd+C to copy.");
    if (button) {
      setCopyButtonState(button, "copy", "Selected");
    }
    return false;
  }
}

/*
 * Token-driven terminal snippet block with 1-click copy.
 * Accepts raw command text directly; optional copyKey wires delegated handlers,
 * otherwise clicks copy the displayed text out of the box.
 */
export function terminalEl(code, label, options = {}) {
  const normalized = typeof options === "boolean" ? { wrap: options } : options;
  const {
    wrap = false,
    copyKey = "",
    copyLabel = "Copy",
    copyTextValue = code,
    iconName = "terminal",
  } = normalized;

  const copyBtnDataset = { copyLabel };
  if (copyKey) {
    copyBtnDataset.copy = copyKey;
  }

  const copyButton = el(
    "button",
    {
      className: "button small",
      attrs: { type: "button" },
      dataset: copyBtnDataset,
      on: copyKey
        ? undefined
        : {
            click: (event) => {
              const btn = event.currentTarget;
              if (btn instanceof HTMLButtonElement) {
                void copyText(copyTextValue, btn);
              }
            },
          },
    },
    icon("copy", { size: 14 }),
    el("span", { text: copyLabel })
  );

  return el(
    "div",
    { className: wrap ? "panel terminal terminal-wrap" : "panel terminal" },
    el(
      "div",
      { className: "bar" },
      el(
        "span",
        { className: "bar-title" },
        icon(iconName, { size: 14 }),
        el("span", { text: label })
      ),
      copyButton
    ),
    el("pre", null, el("code", { text: String(code ?? "") }))
  );
}

/* Format ISO timestamps concisely for audit logs, node health, and session views. */
export function formatTimestamp(isoString) {
  if (!isoString) {
    return "Never";
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return String(isoString);
  }
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
