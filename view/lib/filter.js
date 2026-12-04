import { duplicateKey } from "./url.js";

/**
 * @param {TabInfo} tab
 * @param {Map<string, number>} urlCounts
 */
export function isDuplicate(tab, urlCounts) {
  return (urlCounts.get(duplicateKey(tab.url)) ?? 0) > 1;
}

/**
 * @param {TabInfo[]} tabs
 * @param {boolean} closePinned Whether pinned tabs may be closed.
 */
export function closableTabs(tabs, closePinned) {
  return closePinned ? tabs : tabs.filter((tab) => !tab.pinned);
}

/**
 * @param {TabInfo[]} tabs
 * @param {Map<string, number>} urlCounts
 */
export function countDuplicates(tabs, urlCounts) {
  return tabs.filter((tab) => isDuplicate(tab, urlCounts)).length;
}

/**
 * Orders the copies of a URL by which to keep: pinned, then in a tab group,
 * then the active tab of a window, then loaded, then most recently used.
 *
 * @type {TabComparator}
 */
export function compareKeep(a, b) {
  return (
    Number(b.pinned) - Number(a.pinned) ||
    Number(b.groupId !== -1) - Number(a.groupId !== -1) ||
    Number(b.active) - Number(a.active) ||
    Number(a.discarded) - Number(b.discarded) ||
    b.lastAccessed - a.lastAccessed ||
    a.id - b.id
  );
}

/**
 * Keeps one of the copies of a URL, by `compareKeep` unless `keepId` picks
 * another, and closes the closable rest.
 *
 * @param {TabInfo[]} copies
 * @param {boolean} closePinned Whether pinned copies may be closed.
 * @param {number} [keepId]
 * @returns {CleanUpStep | null} Null if there is nothing to close.
 */
export function cleanUpStep(copies, closePinned, keepId) {
  const sorted = copies.toSorted(compareKeep);
  const keep = sorted.find((tab) => tab.id === keepId) ?? sorted[0];
  const rest = sorted.filter((tab) => tab !== keep);
  const close = closableTabs(rest, closePinned);
  if (!keep || !close.length) {
    return null;
  }
  return { keep, kept: rest.filter((tab) => !close.includes(tab)), close };
}

/**
 * The copies of each duplicated URL, by `duplicateKey()`.
 *
 * @param {TabInfo[]} tabs
 * @param {Map<string, number>} urlCounts
 */
function duplicateSets(tabs, urlCounts) {
  /** @type {Map<string, TabInfo[]>} */
  const sets = new Map();
  for (const tab of tabs) {
    if (isDuplicate(tab, urlCounts)) {
      const key = duplicateKey(tab.url);
      sets.set(key, [...(sets.get(key) ?? []), tab]);
    }
  }
  return sets;
}

/**
 * Per duplicated URL with tabs to close, which to keep and which to close.
 *
 * @param {TabInfo[]} tabs
 * @param {Map<string, number>} urlCounts
 * @param {boolean} closePinned Whether pinned copies may be closed.
 * @returns {Map<string, CleanUpStep>}
 */
export function planCleanup(tabs, urlCounts, closePinned) {
  /** @type {Map<string, CleanUpStep>} */
  const plan = new Map();
  for (const [key, copies] of duplicateSets(tabs, urlCounts)) {
    const step = cleanUpStep(copies, closePinned);
    if (step) {
      plan.set(key, step);
    }
  }
  return plan;
}

export const DUPLICATE_KEYWORD = "is:duplicate";

/**
 * Splits the `is:duplicate` keyword off a search query.
 *
 * @param {string} query
 */
export function parseQuery(query) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const rest = words.filter((word) => word.toLowerCase() !== DUPLICATE_KEYWORD);
  return { text: rest.join(" "), duplicatesOnly: rest.length < words.length };
}

/**
 * @param {TabInfo[]} tabs
 * @param {string} query Search text, optionally with `is:duplicate`.
 * @param {Map<string, number>} urlCounts
 */
export function filterTabs(tabs, query, urlCounts) {
  const { text, duplicatesOnly } = parseQuery(query);
  const needle = text.toLowerCase();
  return tabs.filter(
    (tab) =>
      (!duplicatesOnly || isDuplicate(tab, urlCounts)) &&
      (!needle ||
        tab.title.toLowerCase().includes(needle) ||
        tab.url.toLowerCase().includes(needle)),
  );
}
