/*
 * Recommended + live search UI widget for HansOnHub.
 * Features blank-state curated recommendations, 150ms debounced filtering,
 * safe DOM <mark> highlighting (zero innerHTML), Cmd/Ctrl+K & / shortcuts,
 * arrow-key navigation with scrollIntoView, and mobile expansion.
 */

import { announce, copyText, el } from "./dom.js";
import { icon } from "./icons.js";
import { searchCatalog, smartSnippet } from "./search-index.js";
import { cycleTheme } from "./theme.js";

const DEBOUNCE_MS = 150;
const QUICK_ACTION_COPY = {
  "copy-quickstart": "npx @hansonhub/cli up",
  "copy-agent-prompt":
    "Run npx @hansonhub/cli init --auto (or from source: git clone https://github.com/kxnghans/HansOnHub.git && cd HansOnHub && bun install && bun run cli -- init --auto). Verify local health with hansonhub doctor --fix, print the Guest Console link, and show me the exact MCP server config for my assistant.",
  "copy-mcp-url": "https://relay.hansonhub.dev/mcp",
};

/* Check if the active event target is an editable form control so "/" never hijacks typing. */
function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

/* Detect macOS for crisp shortcut badge hint. */
function isMacPlatform() {
  if (typeof navigator === "undefined") {
    return false;
  }
  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  return /mac|iphone|ipad/i.test(platform);
}

/*
 * Append highlighted text using pure DOM text nodes and <mark> elements.
 * Merges overlapping token ranges before splitting so output stays minimal and CSP-safe.
 */
function appendHighlighted(parent, text, rawQuery) {
  const source = String(text || "");
  const tokens = String(rawQuery || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    parent.appendChild(document.createTextNode(source));
    return;
  }

  const lower = source.toLowerCase();
  const ranges = [];

  for (const token of tokens) {
    let cursor = 0;
    while (cursor < lower.length) {
      const idx = lower.indexOf(token, cursor);
      if (idx === -1) {
        break;
      }
      ranges.push([idx, idx + token.length]);
      cursor = idx + token.length;
    }
  }

  if (ranges.length === 0) {
    parent.appendChild(document.createTextNode(source));
    return;
  }

  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }

  let offset = 0;
  for (const [start, end] of merged) {
    if (start > offset) {
      parent.appendChild(document.createTextNode(source.slice(offset, start)));
    }
    parent.appendChild(el("mark", { text: source.slice(start, end) }));
    offset = end;
  }
  if (offset < source.length) {
    parent.appendChild(document.createTextNode(source.slice(offset)));
  }
}

/* Create and wire the complete header search widget. */
export function createSearchWidget({ onNavigate, onAction } = {}) {
  const listboxId = "hh-search-listbox";
  let isOpen = false;
  let activeIndex = -1;
  let flatItems = [];
  let itemButtons = [];
  let debounceTimer = null;

  const shortcutHint = isMacPlatform() ? "Cmd K" : "Ctrl K";

  const input = el("input", {
    className: "hh-search-input",
    attrs: {
      type: "search",
      placeholder: "Search docs & tools",
      autocomplete: "off",
      spellcheck: "false",
      role: "combobox",
      "aria-label": "Search HansOnHub",
      "aria-autocomplete": "list",
      "aria-expanded": "false",
      "aria-controls": listboxId,
    },
  });

  const clearButton = el(
    "button",
    {
      className: "hh-search-clear",
      attrs: {
        type: "button",
        "aria-label": "Clear search",
        hidden: true,
      },
    },
    icon("close", { size: 14 })
  );

  const kbdBadge = el("kbd", {
    className: "hh-search-kbd",
    text: shortcutHint,
    attrs: { "aria-hidden": "true" },
  });

  const mobileTrigger = el(
    "button",
    {
      className: "hh-search-mobile-trigger",
      attrs: {
        type: "button",
        "aria-label": "Open search",
        "aria-expanded": "false",
      },
    },
    icon("search", { size: 16 })
  );

  const mobileClose = el(
    "button",
    {
      className: "hh-search-mobile-close",
      attrs: {
        type: "button",
        "aria-label": "Close search",
      },
    },
    icon("close", { size: 16 })
  );

  const shell = el(
    "div",
    { className: "hh-search-shell" },
    icon("search", { size: 15, className: "hh-search-icon" }),
    input,
    clearButton,
    kbdBadge
  );

  const headerLabel = el("span", { text: "Recommended" });
  const headerCount = el("span", { text: "" });
  const dropdownHeader = el("div", { className: "hh-search-header" }, headerLabel, headerCount);

  const listContainer = el("div", {
    className: "hh-search-list",
    id: listboxId,
    attrs: { role: "listbox", "aria-label": "Search results" },
  });

  const listWrap = el("div", { className: "hh-search-list-wrap" }, listContainer);

  const footerHints = el(
    "div",
    { className: "hh-search-footer", attrs: { "aria-hidden": "true" } },
    el(
      "div",
      { className: "hh-search-hints" },
      el("span", { className: "hh-search-hint" }, el("kbd", { text: "Up/Down" }), "navigate"),
      el("span", { className: "hh-search-hint" }, el("kbd", { text: "Enter" }), "select"),
      el("span", { className: "hh-search-hint" }, el("kbd", { text: "Esc" }), "close")
    ),
    el("span", { text: "/" })
  );

  const dropdown = el(
    "div",
    {
      className: "hh-search-dropdown",
      attrs: { hidden: true },
    },
    dropdownHeader,
    listWrap,
    footerHints
  );

  /* Toggle the bottom scroll-fade cue whenever more result rows lie below the visible fold. */
  function syncScrollCue() {
    const remaining = listContainer.scrollHeight - listContainer.clientHeight - listContainer.scrollTop;
    dropdown.classList.toggle("has-more-below", remaining > 4);
  }

  listContainer.addEventListener("scroll", syncScrollCue, { passive: true });

  const root = el(
    "div",
    { className: "hh-search" },
    mobileTrigger,
    shell,
    mobileClose,
    dropdown
  );

  /* Update highlighted row index, ARIA activedescendant, and smooth nearest-edge scroll. */
  function setActiveIndex(nextIndex, shouldScroll = true) {
    if (itemButtons.length === 0) {
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
      return;
    }

    const wrapped =
      ((nextIndex % itemButtons.length) + itemButtons.length) % itemButtons.length;
    activeIndex = wrapped;

    itemButtons.forEach((btn, idx) => {
      const active = idx === activeIndex;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    const activeBtn = itemButtons[activeIndex];
    if (activeBtn) {
      input.setAttribute("aria-activedescendant", activeBtn.id);
      if (shouldScroll) {
        activeBtn.scrollIntoView({ block: "nearest" });
        window.requestAnimationFrame(syncScrollCue);
      }
    }
  }

  /* Execute either a quick action or route navigation when a result is chosen. */
  function activateItem(item) {
    if (!item) {
      return;
    }
    close();
    input.value = "";
    syncInputChrome();

    if (item.action) {
      const handled = typeof onAction === "function" ? onAction(item.action, item) : false;
      if (handled !== true) {
        if (item.action === "toggle-theme") {
          cycleTheme();
        } else if (Object.hasOwn(QUICK_ACTION_COPY, item.action)) {
          void copyText(QUICK_ACTION_COPY[item.action]);
        }
      }
      return;
    }

    if (item.route) {
      if (typeof onNavigate === "function") {
        onNavigate(item.route, item);
      } else {
        window.location.hash = `#${item.route}`;
      }
      announce(`Navigated to ${item.title}.`);
    }
  }

  function syncInputChrome() {
    const hasQuery = input.value.length > 0;
    clearButton.hidden = !hasQuery;
    kbdBadge.hidden = hasQuery || isOpen;
  }

  /* Render either curated blank-state recommendations or weighted live query matches. */
  function renderResults(rawQuery) {
    const result = searchCatalog(rawQuery, 10);
    flatItems = [];
    itemButtons = [];
    listContainer.replaceChildren();
    listContainer.scrollTop = 0;
    dropdown.classList.toggle("is-recommended", result.isRecommended);

    headerLabel.textContent = result.isRecommended ? "Recommended" : "Matches";
    headerCount.textContent = result.isRecommended
      ? "Quick access"
      : `${result.items.length} ${result.items.length === 1 ? "result" : "results"}`;

    if (result.items.length === 0) {
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
      listContainer.appendChild(
        el(
          "div",
          { className: "hh-search-empty" },
          el("strong", { text: `No matches for "${result.query}"` }),
          el("span", { text: "Try searching for an MCP tool, OAuth, relay, or Quick Start." }),
          el(
            "button",
            {
              className: "button small",
              text: "Show recommended",
              attrs: { type: "button" },
              on: {
                click: () => {
                  input.value = "";
                  syncInputChrome();
                  renderResults("");
                  input.focus();
                },
              },
            }
          )
        )
      );
      return;
    }

    let runningIndex = 0;
    for (const group of result.grouped) {
      const groupNodes = [
        el("div", {
          className: "hh-search-group-label",
          text: group.category,
          attrs: { role: "presentation" },
        }),
      ];

      for (const item of group.items) {
        const optionIndex = runningIndex;
        runningIndex += 1;
        flatItems.push(item);

        const titleNode = el("span", { className: "hh-search-item-title" });
        appendHighlighted(titleNode, item.title, result.query);

        const snippetSource = result.isRecommended
          ? smartSnippet(item.subtitle, "", 76)
          : smartSnippet(`${item.subtitle}. ${item.description}`, result.query, 88);
        const snippetNode = el("span", { className: "hh-search-item-snippet" });
        appendHighlighted(snippetNode, snippetSource, result.query);

        /* Suppress redundant type badges that merely repeat the group heading (Page, MCP Tool, Guide, etc.). */
        const redundantBadges = new Set([
          "Page",
          "MCP Tool",
          "Guide",
          "Recipe",
          "Action",
          "Copy",
          "Jump",
        ]);
        const distinctBadge = item.badge && !redundantBadges.has(item.badge) ? item.badge : "";

        const optionBtn = el(
          "button",
          {
            className: "hh-search-item",
            id: `hh-search-opt-${optionIndex}`,
            attrs: {
              type: "button",
              role: "option",
              "aria-selected": "false",
            },
            on: {
              mouseenter: () => setActiveIndex(optionIndex, false),
              mousedown: (event) => {
                /* Prevent input blur from closing the dropdown before click completes. */
                event.preventDefault();
              },
              click: () => activateItem(item),
            },
          },
          el("span", { className: "hh-search-item-icon" }, icon(item.icon, { size: 15 })),
          el("span", { className: "hh-search-item-body" }, titleNode, snippetNode),
          distinctBadge ? el("span", { className: "hh-search-item-badge", text: distinctBadge }) : null
        );

        itemButtons.push(optionBtn);
        groupNodes.push(optionBtn);
      }

      listContainer.appendChild(el("div", { className: "hh-search-group" }, ...groupNodes));
    }

    setActiveIndex(0, false);
    window.requestAnimationFrame(syncScrollCue);
  }

  function open(mobileMode = false) {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    isOpen = true;
    root.classList.add("is-open");
    if (mobileMode) {
      root.classList.add("is-mobile-open");
    }
    dropdown.hidden = false;
    input.setAttribute("aria-expanded", "true");
    mobileTrigger.setAttribute("aria-expanded", "true");
    syncInputChrome();
    renderResults(input.value);
  }

  function close() {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    isOpen = false;
    root.classList.remove("is-open", "is-mobile-open");
    dropdown.hidden = true;
    input.setAttribute("aria-expanded", "false");
    mobileTrigger.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeIndex = -1;
    syncInputChrome();
  }

  function focusSearch() {
    const narrowViewport = window.matchMedia("(max-width: 860px)").matches;
    open(narrowViewport);
    input.focus();
    input.select();
  }

  /* Debounce non-empty live queries at 150ms; reset immediately to recommendations on clear. */
  input.addEventListener("focus", () => {
    if (!isOpen) {
      open(false);
    }
  });

  input.addEventListener("input", () => {
    syncInputChrome();
    if (!isOpen) {
      open(false);
    }
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (!input.value.trim()) {
      renderResults("");
      return;
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      renderResults(input.value);
    }, DEBOUNCE_MS);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) {
        open(false);
        return;
      }
      setActiveIndex(activeIndex + 1, true);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        open(false);
        return;
      }
      setActiveIndex(activeIndex - 1, true);
    } else if (event.key === "Enter") {
      if (isOpen && activeIndex >= 0 && flatItems[activeIndex]) {
        event.preventDefault();
        activateItem(flatItems[activeIndex]);
      }
    } else if (event.key === "Escape") {
      if (isOpen) {
        event.preventDefault();
        close();
        input.blur();
      }
    }
  });

  clearButton.addEventListener("click", () => {
    input.value = "";
    syncInputChrome();
    renderResults("");
    input.focus();
  });

  mobileTrigger.addEventListener("click", () => {
    open(true);
    input.focus();
  });

  mobileClose.addEventListener("click", () => {
    close();
    mobileTrigger.focus();
  });

  /* Global keyboard shortcuts (Cmd/Ctrl+K and /) plus outside-click dismissal. */
  const handleGlobalKeydown = (event) => {
    const keyLower = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && keyLower === "k") {
      event.preventDefault();
      if (isOpen && document.activeElement === input) {
        close();
        input.blur();
      } else {
        focusSearch();
      }
      return;
    }
    if (
      event.key === "/" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      focusSearch();
    }
  };

  const handleDocumentPointerDown = (event) => {
    if (!isOpen) {
      return;
    }
    if (event.target instanceof Node && !root.contains(event.target)) {
      close();
    }
  };

  document.addEventListener("keydown", handleGlobalKeydown);
  document.addEventListener("pointerdown", handleDocumentPointerDown);

  function destroy() {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    document.removeEventListener("keydown", handleGlobalKeydown);
    document.removeEventListener("pointerdown", handleDocumentPointerDown);
  }

  return {
    root,
    open,
    close,
    focus: focusSearch,
    destroy,
  };
}
