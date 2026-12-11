import {
  COLLAPSED_LIMIT,
  isCollapsible,
  visibleSections,
  visibleTabs,
} from "./lib/layout.js";
import { closableTabs, isAudioTab } from "./lib/filter.js";
import { GROUP_COLORS, groupName, windowLabel } from "./lib/grouping.js";
import { displayPath, displayUrl, domainOf, duplicateKey } from "./lib/url.js";

const FALLBACK_ICON = "../icons/globe.svg";

/** What to show per tab; the first is the default. */
export const LABEL_MODES = ["both", "title", "url"];

/** Whether pinned tabs can be closed; the first is the default. */
export const PINNED_MODES = ["keep", "allow"];

/**
 * @typedef {object} RenderOptions
 * @property {string} label Which of title, URL, or both to show per tab.
 * @property {boolean} markActive Whether to emphasize each window's active tab.
 * @property {boolean} markUnloaded Whether to dim unloaded tabs and note it in their tooltip.
 * @property {Map<number, TabGroupInfo> | null} tabGroups Tab groups to mark rows with, if any.
 * @property {Set<string>} expanded IDs of expanded buckets.
 * @property {Map<string, number>} urlCounts
 * @property {boolean} closePinned Whether pinned tabs can be closed.
 * @property {number} [viewTabId] This Crosstab view's tab, which cannot be closed.
 * @property {Map<string, number>} closableUrlCounts Like `urlCounts`, but only closable tabs.
 * @property {(tab: TabInfo) => void} onOpen
 * @property {(tabs: TabInfo[]) => void} onClose
 * @property {(tab: TabInfo) => void} onCloseCopies
 * @property {(tab: TabInfo) => void} onToggleMute
 * @property {(bucketId: string) => void} onToggle
 * @property {((bucket: Bucket) => number | undefined) | null} cardWindow The window a card shows, if it can take tabs from other windows.
 * @property {boolean} mergeable Whether cards' windows can be merged into others.
 * @property {HTMLElement} mergeMenu The menu each card's merge button toggles.
 * @property {(windowId: number, event: MouseEvent) => void} onMergeMenu Called before the menu toggles.
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Partial<HTMLElementTagNameMap[K]>} [props]
 * @param {...(Node | string)} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/**
 * Marks an element whose focus survives re-rendering, see `preserveFocus()`.
 *
 * @template {HTMLElement} T
 * @param {T} node
 * @param {string} key
 */
function focusable(node, key) {
  node.dataset.focusKey = key;
  return node;
}

/**
 * @param {TabInfo} tab
 * @param {string} mode
 * @param {BucketInfo} bucket
 */
function tabLabel(tab, mode, bucket) {
  // The card heading already names the domain.
  const url =
    bucket.domain === undefined ? displayUrl(tab.url) : displayPath(tab.url);
  if (mode === "url") {
    return el("span", { className: "title", textContent: url });
  }
  const title = el("span", { className: "title", textContent: tab.title });
  if (mode === "both") {
    return el(
      "span",
      { className: "label" },
      title,
      el("span", { className: "url", textContent: url }),
    );
  }
  if (bucket.mixed) {
    return el(
      "span",
      { className: "label" },
      title,
      el("span", { className: "url", textContent: domainOf(tab.url) }),
    );
  }
  return title;
}

/** @param {string} text */
function visuallyHidden(text) {
  return el("span", { className: "visually-hidden", textContent: text });
}

/** @param {TabInfo} tab */
export function favicon(tab) {
  // Not lazy, which would leave cached icons blank for a frame on every render.
  const icon = el("img", {
    src: tab.favIconUrl || FALLBACK_ICON,
    alt: "",
    referrerPolicy: "no-referrer",
  });
  icon.addEventListener("error", () => (icon.src = FALLBACK_ICON), {
    once: true,
  });
  return icon;
}

/**
 * @param {TabInfo} tab
 * @param {number} copies
 * @param {number} others How many of the other copies can be closed.
 * @param {(tab: TabInfo) => void} onCloseCopies
 */
function duplicateBadge(tab, copies, others, onCloseCopies) {
  if (others === 0) {
    const note = " tabs with this URL, the others stay open";
    return el(
      "span",
      { className: "dup", title: `${copies}${note}` },
      String(copies),
      visuallyHidden(note),
    );
  }
  const label = `Review ${copies} copies of this URL`;
  const badge = el("button", {
    className: "dup",
    textContent: String(copies),
    title: label,
    ariaLabel: label,
  });
  badge.addEventListener("click", () => onCloseCopies(tab));
  return focusable(badge, `copies:${tab.id}`);
}

/**
 * @param {TabInfo} tab
 * @param {RenderOptions} options
 * @param {BucketInfo} bucket
 */
function tabRow(
  tab,
  {
    label,
    markActive,
    markUnloaded,
    tabGroups,
    urlCounts,
    closePinned,
    viewTabId,
    closableUrlCounts,
    onOpen,
    onClose,
    onCloseCopies,
    onToggleMute,
  },
  bucket,
) {
  const classes = ["tab"];
  const active = markActive && tab.active;
  if (active) {
    classes.push("active");
  }
  if (tab.discarded && markUnloaded) {
    classes.push("discarded");
  }
  const group = tabGroups?.get(tab.groupId);
  const tooltip = [
    tab.title,
    tab.url,
    ...(tab.pinned ? ["Pinned"] : []),
    ...(group ? [`Tab group: ${groupName(group)}`] : []),
    ...(tab.discarded && markUnloaded ? ["Unloaded"] : []),
    ...(tab.audible ? ["Playing audio"] : []),
    ...(tab.muted ? ["Muted"] : []),
  ];
  const open = el(
    "button",
    { className: classes.join(" "), title: tooltip.join("\n") },
    favicon(tab),
    tabLabel(tab, label, bucket),
  );
  if (active) {
    open.setAttribute("aria-current", "true");
  }
  if (tab.pinned) {
    open.append(visuallyHidden(" (pinned)"));
  }
  if (group) {
    open.append(visuallyHidden(` (tab group ${groupName(group)})`));
  }
  if (tab.discarded) {
    // Not gated on `markUnloaded`, which only concerns visual styling.
    open.append(visuallyHidden(" (unloaded)"));
  }
  open.dataset.tabId = String(tab.id);
  open.addEventListener("click", () => onOpen(tab));

  const li = el("li", {}, focusable(open, `open:${tab.id}`));
  if (tab.pinned) {
    li.classList.add("pinned");
  }
  if (group) {
    li.classList.add("grouped");
    li.style.setProperty("--group-color", GROUP_COLORS[group.color] ?? "");
  }
  if (isAudioTab(tab)) {
    li.append(focusable(muteButton(tab, onToggleMute), `mute:${tab.id}`));
  }
  const closable = closableTabs([tab], closePinned, viewTabId).length > 0;
  const key = duplicateKey(tab.url);
  const copies = urlCounts.get(key) ?? 0;
  if (copies > 1) {
    const others = (closableUrlCounts.get(key) ?? 0) - (closable ? 1 : 0);
    li.append(duplicateBadge(tab, copies, others, onCloseCopies));
  }
  li.append(
    closable
      ? closeButton(tab, onClose)
      : tab.id === viewTabId
        ? viewMarker(tab)
        : pinMarker(),
  );
  return li;
}

/**
 * @param {TabInfo} tab
 * @param {(tab: TabInfo) => void} onToggleMute
 */
export function muteButton(tab, onToggleMute) {
  const action = tab.muted ? "Unmute" : "Mute";
  const button = el(
    "button",
    {
      type: "button",
      className: tab.muted ? "mute muted" : "mute",
      title: `${action} tab`,
      ariaLabel: `${action} ${tab.title}`,
    },
    el("span", { className: "speaker", ariaHidden: "true" }),
  );
  button.addEventListener("click", () => onToggleMute(tab));
  return button;
}

function pinIcon() {
  return el("span", { className: "pin", ariaHidden: "true" });
}

/**
 * @param {TabInfo} tab
 * @param {(tabs: TabInfo[]) => void} onClose
 */
function closeButton(tab, onClose) {
  const close = el(
    "button",
    {
      className: "close",
      title: tab.pinned ? "Close pinned tab" : "Close tab",
      ariaLabel: `Close ${tab.title}`,
    },
    // A pinned tab shows its pin until the row is hovered or focused.
    ...(tab.pinned ? [pinIcon()] : []),
    el("span", { className: "x", ariaHidden: "true" }),
  );
  close.addEventListener("click", () => onClose([tab]));
  return focusable(close, `close:${tab.id}`);
}

/** Takes the close button's place on a pinned tab that is kept open. */
function pinMarker() {
  return el(
    "span",
    { className: "close", title: "Pinned tabs are kept open, see Customize" },
    pinIcon(),
  );
}

/**
 * Takes the close button's place on this Crosstab view.
 *
 * @param {TabInfo} tab
 */
function viewMarker(tab) {
  return el(
    "span",
    { className: "close", title: "This Crosstab tab stays open" },
    ...(tab.pinned ? [pinIcon()] : []),
  );
}

/**
 * @param {Bucket} bucket
 * @param {RenderOptions} options
 * @param {number} [windowId] The window the card shows.
 */
function cardHeading(bucket, options, windowId) {
  const { closePinned, onClose } = options;
  const count = bucket.tabs.length;
  const heading = el("h2");
  if (bucket.color) {
    const dot = el("span", { className: "dot" });
    dot.style.background = bucket.color;
    heading.append(dot);
  }
  if (bucket.pin) {
    heading.append(pinIcon());
  }

  heading.append(
    el("span", {
      className: "name",
      textContent: bucket.label,
      title: bucket.label,
    }),
    ...(bucket.hint
      ? [el("span", { className: "hint", textContent: bucket.hint })]
      : []),
    visuallyHidden(`, ${count} ${count === 1 ? "tab" : "tabs"}`),
  );
  const header = el("header", { className: "card-header" }, heading);
  if (windowId !== undefined && options.mergeable) {
    header.draggable = true;
    header.title = "Drag onto another window to merge";
    header.append(mergeButton(bucket, windowId, options));
  }
  const closable = closableTabs(bucket.tabs, closePinned, options.viewTabId);
  // Outside the heading, which would otherwise include the button's label.
  header.append(
    closable.length
      ? closeAllButton(bucket, closable, onClose)
      : el("span", { className: "n", ariaHidden: "true" }, String(count)),
  );
  return header;
}

/**
 * @param {Bucket} bucket
 * @param {number} windowId
 * @param {RenderOptions} options
 */
function mergeButton(bucket, windowId, { mergeMenu, onMergeMenu }) {
  const label = `Merge ${bucket.label} into…`;
  const button = el(
    "button",
    { className: "merge-into", title: label, ariaLabel: label },
    el("span", { className: "merge-icon", ariaHidden: "true" }),
  );
  button.popoverTargetElement = mergeMenu;
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", (event) => onMergeMenu(windowId, event));
  return focusable(button, `merge-into:${windowId}`);
}

/**
 * Shows the card's tab count, which turns into the action on hover or focus.
 *
 * @param {Bucket} bucket
 * @param {TabInfo[]} closable
 * @param {(tabs: TabInfo[]) => void} onClose
 */
function closeAllButton(bucket, closable, onClose) {
  const count = closable.length;
  const kept = bucket.tabs.filter((tab) => !closable.includes(tab));
  // Kept open: pinned tabs, unless allowed, and this Crosstab view.
  const kind = !kept.length
    ? ""
    : kept.every((tab) => tab.pinned)
      ? "unpinned"
      : "other";
  const tabs = `${kind ? `${kind} ` : ""}${count === 1 ? "tab" : "tabs"} in "${bucket.label}"`;
  const label =
    count === 1
      ? `Close the ${tabs}`
      : `Close ${kind ? "" : "all "}${count} ${tabs}`;
  const action =
    kind === "unpinned"
      ? `Close ${count} unpinned`
      : kind === "other"
        ? `Close ${count} ${count === 1 ? "other" : "others"}`
        : count === 1
          ? "Close tab"
          : `Close all ${count}`;
  const closeAll = el(
    "button",
    { className: "close close-all", title: label, ariaLabel: label },
    el("span", { className: "n", textContent: String(bucket.tabs.length) }),
    el("span", { className: "action", textContent: action }),
  );
  closeAll.addEventListener("click", () => {
    if (count === 1 || confirm(`Close ${count} ${tabs}?`)) {
      onClose(closable);
    }
  });
  return focusable(closeAll, `close-all:${bucket.id}`);
}

/**
 * @param {TabInfo[]} tabs
 * @param {RenderOptions} options
 * @param {BucketInfo} bucket
 */
function tabList(tabs, options, bucket) {
  return el("ul", {}, ...tabs.map((tab) => tabRow(tab, options, bucket)));
}

/**
 * @param {Bucket} bucket
 * @param {boolean} expanded
 * @param {RenderOptions} options
 */
function cardBody(bucket, expanded, options) {
  if (!bucket.sections) {
    return [tabList(visibleTabs(bucket, expanded), options, bucket)];
  }
  return visibleSections(bucket, expanded).flatMap((section) => [
    el("h3", { textContent: section.label }),
    tabList(section.tabs, options, bucket),
  ]);
}

/**
 * @param {Bucket} bucket
 * @param {RenderOptions} options
 */
function card(bucket, options) {
  const expanded = options.expanded.has(bucket.id);
  const windowId = options.cardWindow?.(bucket);
  const section = el(
    "section",
    { className: bucket.current ? "card current" : "card" },
    cardHeading(bucket, options, windowId),
    ...cardBody(bucket, expanded, options),
  );
  if (windowId !== undefined) {
    for (const $open of section.querySelectorAll("button.tab")) {
      /** @type {HTMLButtonElement} */ ($open).draggable = true;
    }
    section.dataset.windowId = String(windowId);
    // Lets the card move and resize smoothly when windows merge.
    section.style.viewTransitionName = `window-${windowId}`;
  }

  if (isCollapsible(bucket)) {
    const more = el("button", {
      className: "more",
      textContent: expanded
        ? "Show less"
        : `Show more (${bucket.tabs.length - COLLAPSED_LIMIT})`,
    });
    more.addEventListener("click", () => options.onToggle(bucket.id));
    section.append(focusable(more, `more:${bucket.id}`));
  }
  return section;
}

/**
 * @param {Bucket[][]} columns
 * @param {RenderOptions} options
 */
export function renderColumns(columns, options) {
  return columns.map((column) =>
    el(
      "div",
      { className: "column" },
      ...column.map((bucket) => card(bucket, options)),
    ),
  );
}

export function renderEmpty() {
  return el("p", { className: "empty", textContent: "No matching tabs." });
}

/**
 * @typedef {object} CleanUpOptions
 * @property {import("./lib/grouping.js").GroupingContext} context
 * @property {boolean} markUnloaded Whether to dim unloaded tabs.
 * @property {(tab: TabInfo) => string | null} cannotKeep Why this copy cannot be kept instead, if so.
 * @property {(tab: TabInfo) => void} onKeep Keeps this copy instead.
 * @property {(tab: TabInfo) => void} onClose Closes this copy now.
 */

/**
 * @param {TabInfo} tab
 * @param {import("./lib/grouping.js").GroupingContext} context
 */
function cleanUpTooltip(tab, context) {
  const group = context.tabGroups.get(tab.groupId);
  return [
    tab.title,
    tab.url,
    windowLabel(tab.windowId, tab.incognito, context),
    ...(group ? [`Tab group: ${groupName(group)}`] : []),
    ...(tab.pinned ? ["Pinned"] : []),
    ...(tab.active ? ["Active tab of its window"] : []),
    ...(tab.discarded ? ["Unloaded"] : []),
    ...(tab.lastAccessed
      ? [`Last used: ${new Date(tab.lastAccessed).toLocaleString()}`]
      : []),
  ].join("\n");
}

/**
 * @param {TabInfo} tab
 * @param {"keep" | "kept" | "close"} role Whether the tab is the one kept,
 *   another that stays open, or one to close.
 * @param {BucketInfo} bucket
 * @param {CleanUpOptions} options
 */
function cleanUpRow(
  tab,
  role,
  bucket,
  { context, markUnloaded, cannotKeep, onKeep, onClose },
) {
  const classes = ["tab"];
  if (tab.active) {
    classes.push("active");
  }
  if (tab.discarded && markUnloaded) {
    classes.push("discarded");
  }
  const keep = el(
    "button",
    {
      className: classes.join(" "),
      type: "button",
      role: "radio",
      ariaChecked: String(role === "keep"),
      tabIndex: role === "keep" ? 0 : -1,
      title: cleanUpTooltip(tab, context),
    },
    favicon(tab),
    tabLabel(tab, "both", bucket),
    visuallyHidden(
      { keep: " (kept)", kept: " (kept open)", close: " (will be closed)" }[
        role
      ],
    ),
  );
  const reason = role === "keep" ? null : cannotKeep(tab);
  if (reason) {
    keep.ariaDisabled = "true";
    keep.title += `\n\n${reason}`;
  } else {
    keep.addEventListener("click", () => onKeep(tab));
  }

  const li = el(
    "li",
    { className: role === "close" ? "closing" : "keeping" },
    focusable(keep, `keep:${tab.id}`),
    role === "close"
      ? closeButton(tab, () => onClose(tab))
      : role === "kept"
        ? pinMarker()
        : el(
            "span",
            { className: "close", ariaHidden: "true" },
            ...(tab.pinned ? [pinIcon()] : []),
          ),
  );
  if (tab.pinned) {
    li.classList.add("pinned");
  }
  const group = context.tabGroups.get(tab.groupId);
  if (group) {
    li.classList.add("grouped");
    li.style.setProperty("--group-color", GROUP_COLORS[group.color] ?? "");
  }
  return li;
}

/**
 * A duplicate set's tabs in the sections of the current grouping.
 *
 * @param {Bucket[]} buckets
 * @param {CleanUpStep} step
 * @param {CleanUpOptions} options
 */
export function renderCleanUpStep(buckets, step, options) {
  /** @param {TabInfo} tab */
  const role = (tab) =>
    tab === step.keep ? "keep" : step.kept.includes(tab) ? "kept" : "close";
  return buckets.flatMap((bucket) =>
    (bucket.sections ?? [bucket]).flatMap((section) => [
      el("h3", {
        textContent:
          section === bucket
            ? bucket.label
            : `${bucket.label} · ${section.label}`,
      }),
      el(
        "ul",
        {},
        ...section.tabs.map((tab) =>
          cleanUpRow(tab, role(tab), bucket, options),
        ),
      ),
    ]),
  );
}
