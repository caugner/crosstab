import { countUrls } from "./lib/grouping.js";
import {
  planMerge,
  planMirror,
  planRestore,
  planWindowMerge,
  snapshotLayout,
} from "./lib/merge.js";

const VIEW_URL = browser.runtime.getURL("view/index.html");

/** Creation timestamps never change once set, so fetch each only once. */
const createdAtCache = new Map();

/** @param {number} id */
async function createdAt(id) {
  if (!createdAtCache.has(id)) {
    const value = await browser.sessions.getTabValue(id, "createdAt");
    // The background may not have set it yet for a brand-new tab.
    if (value === undefined) {
      return undefined;
    }
    createdAtCache.set(id, value);
  }
  return /** @type {number} */ (createdAtCache.get(id));
}

/**
 * @param {browser.tabs.Tab} tab
 * @returns {Promise<TabInfo>}
 */
async function toTabInfo(tab) {
  const id = tab.id ?? -1;
  return {
    id,
    windowId: tab.windowId ?? -1,
    index: tab.index,
    groupId: tab.groupId ?? -1,
    url: tab.url ?? "",
    title: tab.title ?? "",
    favIconUrl: tab.favIconUrl,
    active: tab.active,
    discarded: tab.discarded ?? false,
    pinned: tab.pinned,
    lastAccessed: tab.lastAccessed ?? 0,
    incognito: tab.incognito,
    audible: tab.audible ?? false,
    muted: tab.mutedInfo?.muted ?? false,
    createdAt: await createdAt(id),
  };
}

/** Crosstab views are listed only when there are several, as duplicates. */
const isHiddenView = (/** @type {browser.tabs.Tab[]} */ tabs) => {
  const views = tabs.filter((tab) => tab.url?.startsWith(VIEW_URL));
  return views.length > 1
    ? () => false
    : (/** @type {browser.tabs.Tab} */ tab) => views.includes(tab);
};

/**
 * All tabs in normal windows, except a lone Crosstab view.
 *
 * @returns {Promise<TabData>}
 */
export async function loadTabData() {
  const [windows, currentWindow, groups] = await Promise.all([
    browser.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    browser.windows.getCurrent(),
    browser.tabGroups.query({}),
  ]);

  const allTabs = windows.flatMap((win) => win.tabs ?? []);
  const openIds = new Set(allTabs.map((tab) => tab.id));
  for (const id of createdAtCache.keys()) {
    if (!openIds.has(id)) {
      createdAtCache.delete(id);
    }
  }

  const hidden = isHiddenView(allTabs);
  const tabs = await Promise.all(
    allTabs.filter((tab) => !hidden(tab)).map(toTabInfo),
  );

  return {
    tabs,
    layout: windows.map(toLayoutWindow),
    urlCounts: countUrls(tabs),
    windowOrder: new Map(windows.map((win, i) => [win.id ?? -1, i])),
    currentWindowId: currentWindow.id ?? -1,
    tabGroups: new Map(groups.map((group) => [group.id, group])),
  };
}

/**
 * @param {browser.windows.Window} win
 * @returns {LayoutWindow}
 */
function toLayoutWindow({
  id,
  incognito,
  state,
  left,
  top,
  width,
  height,
  tabs,
}) {
  return {
    id: id ?? -1,
    incognito,
    geometry: { state, left, top, width, height },
    tabs: (tabs ?? []).map((tab) => ({
      id: tab.id ?? -1,
      pinned: tab.pinned,
      groupId: tab.groupId ?? -1,
    })),
  };
}

/**
 * Plans merging all windows into the one showing this view.
 *
 * @param {boolean} asGroups Put each window's ungrouped tabs in a tab group.
 * @param {Set<number>} [only] Merge only these tabs.
 */
export async function prepareMerge(asGroups, only) {
  const [windows, currentWindow, viewTab, groups] = await Promise.all([
    browser.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    browser.windows.getCurrent(),
    browser.tabs.getCurrent(),
    browser.tabGroups.query({}),
  ]);
  const layout = windows.map(toLayoutWindow);
  const targetWindowId = currentWindow.id ?? -1;
  return {
    targetWindowId,
    snapshot: snapshotLayout(layout, groups, targetWindowId),
    ...planMerge(layout, {
      targetWindowId,
      viewTabId: viewTab?.id,
      asGroups,
      only,
    }),
  };
}

/**
 * Plans turning the parts into tab groups in the window showing this view.
 *
 * @param {MirrorPart[]} parts
 */
export async function prepareMirror(parts) {
  const [windows, currentWindow, viewTab, groups] = await Promise.all([
    browser.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    browser.windows.getCurrent(),
    browser.tabs.getCurrent(),
    browser.tabGroups.query({}),
  ]);
  const layout = windows.map(toLayoutWindow);
  const targetWindowId = currentWindow.id ?? -1;
  return {
    targetWindowId,
    snapshot: snapshotLayout(layout, groups, targetWindowId),
    ...planMirror(layout, parts, { targetWindowId, viewTabId: viewTab?.id }),
  };
}

/**
 * Plans moving one window's tabs into another.
 *
 * @param {number} sourceWindowId
 * @param {number} targetWindowId
 */
export async function prepareWindowMerge(sourceWindowId, targetWindowId) {
  const [windows, viewTab, groups] = await Promise.all([
    browser.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    browser.tabs.getCurrent(),
    browser.tabGroups.query({}),
  ]);
  const plan = planWindowMerge(windows.map(toLayoutWindow), groups, {
    sourceWindowId,
    targetWindowId,
  });
  const hidden = isHiddenView(windows.flatMap((win) => win.tabs ?? []));
  const views = (
    windows.find((win) => win.id === sourceWindowId)?.tabs ?? []
  ).filter(hidden).length;
  return {
    ...plan,
    /** Like the card, without a hidden Crosstab view. */
    shownTabCount: plan.tabCount - views,
    movedViewTabId:
      viewTab?.windowId === sourceWindowId ? viewTab.id : undefined,
  };
}

/**
 * Plans moving one tab to the end of another window.
 *
 * @param {number} tabId
 * @param {number} targetWindowId
 */
export async function prepareTabMove(tabId, targetWindowId) {
  const [windows, groups] = await Promise.all([
    browser.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    browser.tabGroups.query({}),
  ]);
  const source = windows.find((win) =>
    win.tabs?.some(({ id }) => id === tabId),
  );
  return planWindowMerge(windows.map(toLayoutWindow), groups, {
    sourceWindowId: source?.id ?? -1,
    targetWindowId,
    only: new Set([tabId]),
  });
}

/**
 * Brings this view to the front, if a window merge moved it along.
 *
 * @param {{targetWindowId: number, movedViewTabId?: number}} plan
 */
export async function showMovedView(plan) {
  if (plan.movedViewTabId !== undefined) {
    // A tab moved to another window is not selected there.
    await browser.tabs.update(plan.movedViewTabId, { active: true });
    await browser.windows.update(plan.targetWindowId, { focused: true });
  }
}

/** @param {{targetWindowId: number, steps: MergeStep[]}} plan */
export async function runMerge({ targetWindowId: windowId, steps }) {
  for (const step of steps) {
    switch (step.type) {
      case "moveTabs":
        await browser.tabs.move(step.tabIds, { windowId, index: step.index });
        break;
      case "moveGroup":
        await browser.tabGroups.move(step.groupId, { windowId, index: -1 });
        break;
      case "group": {
        const groupId = await browser.tabs.group({
          tabIds: step.tabIds,
          createProperties: { windowId },
        });
        await browser.tabGroups.update(groupId, {
          title: step.title,
          color: /** @type {browser.tabGroups.Color} */ (step.color),
        });
        break;
      }
    }
  }
}

/**
 * Puts tabs back into their windows and groups as recorded before a merge.
 *
 * @param {LayoutSnapshot} snapshot
 */
export async function undoMerge(snapshot) {
  const windows = await browser.windows.getAll({
    populate: true,
    windowTypes: ["normal"],
  });
  const liveTabs = new Map(
    windows.flatMap((win) => win.tabs ?? []).map((tab) => [tab.id ?? -1, tab]),
  );
  const restore = planRestore(snapshot, {
    tabIds: new Set(liveTabs.keys()),
    windowIds: new Set(windows.map((win) => win.id ?? -1)),
  });

  for (const win of restore) {
    const { pinnedTabIds, unpinnedTabIds, groups } = win;
    const tabIds = [...pinnedTabIds, ...unpinnedTabIds];
    await browser.tabs.ungroup(tabIds);
    await Promise.all(
      tabIds
        .filter((id) => liveTabs.get(id)?.pinned !== pinnedTabIds.includes(id))
        .map((id) =>
          browser.tabs.update(id, { pinned: pinnedTabIds.includes(id) }),
        ),
    );

    const windowId =
      win.windowId ??
      (await browser.windows.create({ ...win.createData, tabId: tabIds[0] }))
        .id;
    if (pinnedTabIds.length) {
      await browser.tabs.move(pinnedTabIds, { windowId, index: 0 });
    }
    if (unpinnedTabIds.length) {
      const pinned = await browser.tabs.query({ windowId, pinned: true });
      await browser.tabs.move(unpinnedTabIds, {
        windowId,
        index: pinned.length,
      });
    }

    for (const { tabIds: members, title, color, collapsed } of groups) {
      const groupId = await browser.tabs.group({
        tabIds: members,
        createProperties: { windowId },
      });
      await browser.tabGroups.update(groupId, {
        title,
        color: /** @type {browser.tabGroups.Color} */ (color),
        collapsed,
      });
    }
  }
  // Only now, as restoring may have moved this view to another window.
  const viewTab = await browser.tabs.getCurrent();
  if (viewTab?.id !== undefined && viewTab.windowId !== undefined) {
    await browser.tabs.update(viewTab.id, { active: true });
    await browser.windows.update(viewTab.windowId, { focused: true });
  }
}

/** @param {TabInfo} tab */
export async function focusTab(tab) {
  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
}

/**
 * @param {TabInfo[]} tabs
 * @param {boolean} muted
 */
export async function setMuted(tabs, muted) {
  // Per tab, so one closed meanwhile doesn't affect the others.
  await Promise.allSettled(
    tabs.map((tab) => browser.tabs.update(tab.id, { muted })),
  );
}

/** @param {TabInfo[]} tabs */
export async function closeTabs(tabs) {
  // Per tab, so one already-closed tab doesn't keep the others open.
  const results = await Promise.allSettled(
    tabs.map((tab) => browser.tabs.remove(tab.id)),
  );
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("Some tabs could not be closed");
  }
}

/** Firefox lists at most this many recently closed sessions. */
const MAX_RECENTLY_CLOSED = 25;

/** How long to wait for closed tabs to show up as recently closed. */
const SESSIONS_TIMEOUT = 2000;
const SESSIONS_POLL = 50;

async function recentlyClosed() {
  return browser.sessions.getRecentlyClosed({
    maxResults: MAX_RECENTLY_CLOSED,
  });
}

/**
 * Closes the tabs, returning the session IDs to restore those that closed
 * with. A tab that was the last in its window is restored with its window.
 *
 * @param {TabInfo[]} tabs
 * @returns {Promise<string[]>}
 */
export async function closeTabsForUndo(tabs) {
  const before = new Set((await recentlyClosed()).map(sessionId));
  const results = await Promise.allSettled(
    tabs.map((tab) => browser.tabs.remove(tab.id)),
  );
  const closed = tabs.filter((_, i) => results[i].status === "fulfilled");
  /** @type {string[]} */
  let sessionIds = [];
  // Closed tabs are listed only once the session store catches up.
  for (
    const deadline = Date.now() + SESSIONS_TIMEOUT;
    sessionIds.length < closed.length && Date.now() < deadline;
    await new Promise((resolve) => setTimeout(resolve, SESSIONS_POLL))
  ) {
    const sessions = (await recentlyClosed()).filter(
      (session) => !before.has(sessionId(session)),
    );
    sessionIds = matchSessions(closed, sessions);
  }
  return sessionIds;
}

/**
 * @param {TabInfo[]} tabs
 * @param {browser.sessions.Session[]} sessions Newly closed, newest first.
 */
function matchSessions(tabs, sessions) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const tab of tabs) {
    const matches = sessions.filter(
      (session) =>
        !ids.has(sessionId(session)) &&
        (session.tab
          ? session.tab.url === tab.url
          : session.window?.tabs?.some((other) => other.url === tab.url)),
    );
    const match = matches[0];
    if (match) {
      ids.add(sessionId(match));
    }
  }
  // Oldest first, so restoring puts tabs back in order.
  return sessions
    .map(sessionId)
    .filter((id) => ids.has(id))
    .reverse();
}

/** @param {browser.sessions.Session} session */
function sessionId(session) {
  return session.tab?.sessionId ?? session.window?.sessionId ?? "";
}

/**
 * Restores in the given order, returning how many were restored; sessions
 * expire as more tabs close.
 *
 * @param {string[]} sessionIds
 */
export async function restoreTabs(sessionIds) {
  let restored = 0;
  for (const id of sessionIds) {
    try {
      await browser.sessions.restore(id);
      restored++;
    } catch {
      // Expired, or already restored from the browser's history.
    }
  }
  return restored;
}

/** @param {() => void} listener Called on any change to tabs, windows, or tab groups. */
export function onTabDataChanged(listener) {
  browser.tabs.onUpdated.addListener(listener, {
    properties: [
      "audible",
      "discarded",
      "favIconUrl",
      "groupId",
      "mutedInfo",
      "pinned",
      "title",
      "url",
    ],
  });
  for (const event of [
    browser.tabs.onCreated,
    browser.tabs.onRemoved,
    browser.tabs.onMoved,
    browser.tabs.onAttached,
    browser.tabs.onActivated,
    browser.windows.onRemoved,
    browser.tabGroups.onCreated,
    browser.tabGroups.onUpdated,
    browser.tabGroups.onRemoved,
    browser.tabGroups.onMoved,
  ]) {
    event.addListener(listener);
  }
}
