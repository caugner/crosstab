import { timeBucket } from "./time.js";
import { domainOf, duplicateKey } from "./url.js";

/** @type {Record<string, string>} */
export const GROUP_COLORS = {
  blue: "#0090ed",
  purple: "#9059ff",
  cyan: "#00b3f4",
  orange: "#e27f2e",
  yellow: "#c9a400",
  pink: "#e31587",
  green: "#2ac3a2",
  gray: "#8f8f9d",
  red: "#e22850",
};

/** @param {TabGroupInfo} group */
export function groupName(group) {
  return group.title || "Unnamed group";
}

/** @typedef {Pick<TabData, "windowOrder" | "currentWindowId" | "tabGroups"> & {now?: number}} GroupingContext */

/**
 * @param {number} windowId
 * @param {boolean} incognito
 * @param {Pick<TabData, "windowOrder" | "currentWindowId">} context
 */
export function windowLabel(
  windowId,
  incognito,
  { windowOrder, currentWindowId },
) {
  const notes = [
    ...(incognito ? ["Private"] : []),
    ...(windowId === currentWindowId ? ["Current"] : []),
  ];
  const suffix = notes.length ? ` (${notes.join(", ")})` : "";
  return `Window ${(windowOrder.get(windowId) ?? 0) + 1}${suffix}`;
}

/** @type {Record<string, (tab: TabInfo, context: GroupingContext) => BucketInfo>} */
export const GROUPINGS = {
  window(tab, context) {
    return {
      key: tab.windowId,
      label: windowLabel(tab.windowId, tab.incognito, context),
      order: context.windowOrder.get(tab.windowId) ?? 0,
      current: tab.windowId === context.currentWindowId,
    };
  },
  domain(tab) {
    const domain = domainOf(tab.url);
    return { key: domain, label: domain, domain };
  },
  domainWindow: (tab, context) => GROUPINGS.domain(tab, context),
  tabGroup(tab, context) {
    const { tabGroups, windowOrder } = context;
    const group = tabGroups.get(tab.groupId);
    if (!group) {
      return { key: -1, label: "Ungrouped", order: Infinity };
    }
    return {
      key: group.id,
      label: groupName(group),
      color: GROUP_COLORS[group.color],
      order: windowOrder.get(group.windowId),
      // A tab group is in one window, which only matters with several.
      ...(windowOrder.size > 1 &&
        windowOrder.has(group.windowId) && {
          hint: windowLabel(group.windowId, tab.incognito, context),
        }),
    };
  },
  loaded: (tab) =>
    tab.discarded
      ? { key: "unloaded", label: "Unloaded", order: 1 }
      : { key: "loaded", label: "Loaded", order: 0 },
  lastAccessed: (tab, { now }) => timeBucket(tab.lastAccessed, now),
  created: (tab, { now }) => timeBucket(tab.createdAt, now),
};

/**
 * Groupings that subdivide their buckets into sections.
 *
 * @type {Partial<typeof GROUPINGS>}
 */
const SECTIONINGS = {
  domainWindow: GROUPINGS.window,
};

/** Groupings that list tabs per window, where each window's active tab matters. */
export const PER_WINDOW_GROUPINGS = new Set(["window", "domainWindow"]);

/**
 * The grouping to use until one is chosen: by domain if all tabs are in one
 * window, where a single window card would just repeat the tab strip.
 * Crosstab tabs don't count, as they are listed when there are several.
 *
 * @param {readonly {windowId: number, url: string}[]} tabs
 * @param {string} viewUrl
 * @returns {string | null} `null` if there are no tabs to decide by.
 */
export function defaultGroupBy(tabs, viewUrl) {
  const windows = new Set(
    tabs
      .filter((tab) => !tab.url.startsWith(viewUrl))
      .map((tab) => tab.windowId),
  ).size;
  return windows === 0 ? null : windows === 1 ? "domain" : "window";
}

/** What to group the tabs outside tab groups by, when grouped by tab group. */
export const UNGROUPED_BY = ["none", "window", "domain", "domainWindow"];

/** Groupings whose single-tab buckets are collected into one bucket. */
const COLLECTING = new Set(["domain", "domainWindow"]);

/**
 * @param {Section[]} parts
 * @param {TabInfo[]} sorted
 * @returns {Section[]}
 */
function collectSingles(parts, sorted) {
  const singles = new Set(
    parts.filter((part) => part.tabs.length === 1).map((part) => part.tabs[0]),
  );
  if (singles.size < 2) {
    return parts;
  }
  return [
    ...parts.filter((part) => part.tabs.length > 1),
    {
      key: "(other)",
      label: "Other domains",
      mixed: true,
      tabs: sorted.filter((tab) => singles.has(tab)),
    },
  ];
}

/** @type {Record<string, (context: Pick<TabData, "windowOrder">) => TabComparator>} */
export const SORTERS = {
  recent: () => (a, b) => b.lastAccessed - a.lastAccessed,
  order:
    ({ windowOrder }) =>
    (a, b) =>
      (windowOrder.get(a.windowId) ?? 0) - (windowOrder.get(b.windowId) ?? 0) ||
      a.index - b.index,
  title: () => (a, b) => a.title.localeCompare(b.title),
  url: () => (a, b) => a.url.localeCompare(b.url),
};

/**
 * @template T, K
 * @param {Iterable<T>} items
 * @param {(item: T) => K} keyOf
 * @returns {Map<K, number>}
 */
export function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Partitions tabs, keeping their order within each part. Parts are ordered
 * by their `order`, or else largest first.
 *
 * @param {TabInfo[]} tabs
 * @param {(tab: TabInfo) => BucketInfo} infoOf
 * @returns {Section[]}
 */
function partition(tabs, infoOf) {
  /** @type {Map<string | number, Section>} */
  const byKey = new Map();
  for (const tab of tabs) {
    const info = infoOf(tab);
    let part = byKey.get(info.key);
    if (!part) {
      part = { ...info, tabs: [] };
      byKey.set(info.key, part);
    }
    part.tabs.push(tab);
  }
  return [...byKey.values()].sort(
    (a, b) =>
      (a.order ?? 0) - (b.order ?? 0) ||
      b.tabs.length - a.tabs.length ||
      a.label.localeCompare(b.label),
  );
}

/**
 * @param {TabInfo[]} tabs
 * @param {object} options
 * @param {string} options.groupBy
 * @param {string} options.sortBy
 * @param {string} [options.ungroupedBy] One of `UNGROUPED_BY`, used when grouped by tab group.
 * @param {Map<number, number> | null} [options.ranks] Previous row positions to keep, if any.
 * @param {GroupingContext} context
 * @returns {Bucket[]}
 */
export function groupTabs(
  tabs,
  { groupBy, sortBy, ungroupedBy = "none", ranks = null },
  context,
) {
  const sort = SORTERS[sortBy](context);
  /** @type {TabComparator} */
  const sorter = (a, b) => Number(b.pinned) - Number(a.pinned) || sort(a, b);
  /** @type {TabComparator} */
  const comparator = ranks
    ? (a, b) =>
        (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity) ||
        sorter(a, b)
    : sorter;
  const sorted = tabs.toSorted(comparator);
  if (groupBy === "tabGroup") {
    return tabGroupBuckets(sorted, ungroupedBy, context);
  }
  return bucketsOf(sorted, groupBy, context);
}

/**
 * Pinned tabs first, then each tab group, then the other tabs.
 *
 * @param {TabInfo[]} sorted
 * @param {string} ungroupedBy
 * @param {GroupingContext} context
 * @returns {Bucket[]}
 */
function tabGroupBuckets(sorted, ungroupedBy, context) {
  const pinned = sorted.filter((tab) => tab.pinned);
  const rest = sorted.filter((tab) => !tab.pinned);
  const inGroup = (/** @type {TabInfo} */ tab) =>
    context.tabGroups.has(tab.groupId);

  /** @type {Bucket[]} */
  const buckets = [];
  if (pinned.length) {
    const sections = partition(pinned, (tab) => GROUPINGS.window(tab, context));
    buckets.push({
      key: "pinned",
      label: "Pinned",
      pin: true,
      id: "pinned",
      // A single window needs no headings, but is named if there are several.
      ...(sections.length > 1
        ? { sections, tabs: sections.flatMap((section) => section.tabs) }
        : {
            tabs: pinned,
            ...(context.windowOrder.size > 1 && { hint: sections[0].label }),
          }),
    });
  }
  buckets.push(...bucketsOf(rest.filter(inGroup), "tabGroup", context));
  const ungrouped = rest.filter((tab) => !inGroup(tab));
  if (ungroupedBy === "none") {
    buckets.push(...bucketsOf(ungrouped, "tabGroup", context));
  } else {
    // The cards hold only the ungrouped tabs, so they are not the window's.
    buckets.push(
      ...bucketsOf(ungrouped, ungroupedBy, context).map((bucket) => ({
        ...bucket,
        hint: "Ungrouped",
        current: false,
      })),
    );
  }
  return buckets;
}

/**
 * @param {TabInfo[]} sorted
 * @param {string} groupBy
 * @param {GroupingContext} context
 * @returns {Bucket[]}
 */
function bucketsOf(sorted, groupBy, context) {
  const sectionOf = SECTIONINGS[groupBy];
  let parts = partition(sorted, (tab) => GROUPINGS[groupBy](tab, context));
  if (COLLECTING.has(groupBy)) {
    parts = collectSingles(parts, sorted);
  }
  return parts.map((part) => {
    const id = `${groupBy}:${part.key}`;
    if (!sectionOf) {
      return { ...part, id };
    }
    const sections = partition(part.tabs, (tab) => sectionOf(tab, context));
    return {
      ...part,
      id,
      sections,
      tabs: sections.flatMap((section) => section.tabs),
    };
  });
}

/**
 * Tabs per `duplicateKey()`. Internal pages like `about:newtab` are not counted.
 *
 * @param {TabInfo[]} tabs
 */
export function countUrls(tabs) {
  return countBy(
    tabs.filter((tab) => !tab.url.startsWith("about:")),
    (tab) => duplicateKey(tab.url),
  );
}

/**
 * Domains with the most tabs, then by name.
 *
 * @param {TabInfo[]} tabs
 * @returns {[domain: string, count: number][]}
 */
export function domainOptions(tabs) {
  return [...countBy(tabs, (tab) => domainOf(tab.url))].sort(
    ([a, m], [b, n]) => n - m || a.localeCompare(b),
  );
}
