import { GROUP_COLORS } from "./grouping.js";

const COLORS = Object.keys(GROUP_COLORS);
const NO_GROUP = -1;

/**
 * Steps that move every tab (or only the given ones) of the windows sharing
 * the target's privacy into the target window, keeping window and tab order.
 *
 * @param {LayoutWindow[]} allWindows All windows, in window-list order.
 * @param {{targetWindowId: number, viewTabId?: number, asGroups: boolean, only?: Set<number>}} options
 * @returns {MergePlan}
 */
export function planMerge(
  allWindows,
  { targetWindowId, viewTabId, asGroups, only },
) {
  const windows = only
    ? allWindows.map((win) =>
        win.id === targetWindowId ? win : onlyTabs(win, only),
      )
    : allWindows;
  const target = windows.find((win) => win.id === targetWindowId);
  if (!target) {
    return { steps: [], windowCount: 0, tabCount: 0, groupCount: 0 };
  }
  const sources = windows.filter(
    (win) =>
      win.id !== target.id &&
      win.incognito === target.incognito &&
      win.tabs.length,
  );

  /** @type {MergeStep[]} */
  const steps = [];
  let colorIndex = 0;
  /**
   * @param {LayoutWindow} win
   * @param {number[]} tabIds
   * @returns {MergeStep}
   */
  const newGroup = (win, tabIds) => ({
    type: "group",
    tabIds,
    title: `Window ${windows.indexOf(win) + 1}`,
    color: COLORS[colorIndex++ % COLORS.length],
  });

  // Firefox silently ignores moves across the pinned/unpinned boundary, so
  // pinned and first-unpinned positions must be exact.
  let pinnedCount = target.tabs.filter((tab) => tab.pinned).length;

  const viewTab = target.tabs.find((tab) => tab.id === viewTabId);
  if (viewTab && !viewTab.pinned) {
    steps.push({ type: "moveTabs", tabIds: [viewTab.id], index: pinnedCount });
  }
  if (asGroups) {
    const ungrouped = target.tabs
      .filter(
        (tab) =>
          !tab.pinned &&
          tab.groupId === NO_GROUP &&
          tab !== viewTab &&
          (!only || only.has(tab.id)),
      )
      .map((tab) => tab.id);
    if (ungrouped.length) {
      steps.push(newGroup(target, ungrouped));
    }
  }

  const sourceStart = steps.length;
  for (const win of sources) {
    const pinned = win.tabs.filter((tab) => tab.pinned).map((tab) => tab.id);
    if (pinned.length) {
      steps.push({ type: "moveTabs", tabIds: pinned, index: pinnedCount });
      pinnedCount += pinned.length;
    }

    const unpinned = win.tabs.filter((tab) => !tab.pinned);
    const ungrouped = unpinned
      .filter((tab) => tab.groupId === NO_GROUP)
      .map((tab) => tab.id);
    const movedGroups = new Set();
    /** @type {number[]} */
    let run = [];
    const flush = () => {
      if (run.length) {
        steps.push({ type: "moveTabs", tabIds: run, index: -1 });
        run = [];
      }
    };
    for (const tab of unpinned) {
      if (tab.groupId !== NO_GROUP) {
        if (!movedGroups.has(tab.groupId)) {
          movedGroups.add(tab.groupId);
          flush();
          steps.push({ type: "moveGroup", groupId: tab.groupId });
        }
      } else if (!asGroups) {
        run.push(tab.id);
      } else if (tab.id === ungrouped[0]) {
        steps.push(newGroup(win, ungrouped));
      }
    }
    flush();
  }

  return {
    steps,
    windowCount: sources.length,
    tabCount: sources.reduce((sum, win) => sum + win.tabs.length, 0),
    groupCount: steps
      .slice(sourceStart)
      .filter((step) => step.type === "group" || step.type === "moveGroup")
      .length,
  };
}

/**
 * The window with only the given tabs. Those of a group that is not wholly
 * included move on their own, leaving the group behind.
 *
 * @param {LayoutWindow} win
 * @param {Set<number>} only
 * @returns {LayoutWindow}
 */
function onlyTabs(win, only) {
  const partial = new Set(
    win.tabs
      .filter((tab) => tab.groupId !== NO_GROUP && !only.has(tab.id))
      .map((tab) => tab.groupId),
  );
  return {
    ...win,
    tabs: win.tabs
      .filter((tab) => only.has(tab.id))
      .map((tab) =>
        partial.has(tab.groupId) ? { ...tab, groupId: NO_GROUP } : tab,
      ),
  };
}

/**
 * @param {LayoutWindow[]} windows
 * @param {number} sourceWindowId
 * @param {number} targetWindowId
 */
export function canMergeWindows(windows, sourceWindowId, targetWindowId) {
  const source = windows.find((win) => win.id === sourceWindowId);
  const target = windows.find((win) => win.id === targetWindowId);
  return (
    source !== undefined &&
    target !== undefined &&
    source !== target &&
    source.incognito === target.incognito
  );
}

/**
 * Moves one window's tabs (or only the given ones) into another as they are,
 * with a snapshot of only these two windows, so undoing leaves others alone.
 *
 * @param {LayoutWindow[]} windows
 * @param {browser.tabGroups.TabGroup[]} groups
 * @param {{sourceWindowId: number, targetWindowId: number, only?: Set<number>}} options
 */
export function planWindowMerge(
  windows,
  groups,
  { sourceWindowId, targetWindowId, only },
) {
  const pair = canMergeWindows(windows, sourceWindowId, targetWindowId)
    ? windows.filter(
        (win) => win.id === sourceWindowId || win.id === targetWindowId,
      )
    : [];
  return {
    targetWindowId,
    snapshot: snapshotLayout(pair, groups, targetWindowId),
    ...planMerge(pair, { targetWindowId, asGroups: false, only }),
  };
}

/**
 * Steps that move the given tabs into the target window, in order, each part
 * as a tab group at the end. Pinned tabs and tabs of the other privacy stay.
 *
 * @param {LayoutWindow[]} windows All windows, in window-list order.
 * @param {MirrorPart[]} parts
 * @param {{targetWindowId: number, viewTabId?: number}} options
 * @returns {MirrorPlan}
 */
export function planMirror(windows, parts, { targetWindowId, viewTabId }) {
  const target = windows.find((win) => win.id === targetWindowId);
  if (!target) {
    return { steps: [], tabCount: 0, groupCount: 0, keptCount: 0 };
  }
  const movable = new Set(
    windows
      .filter((win) => win.incognito === target.incognito)
      .flatMap((win) => win.tabs)
      .filter((tab) => !tab.pinned && tab.id !== viewTabId)
      .map((tab) => tab.id),
  );

  /** @type {MergeStep[]} */
  const steps = [];
  let tabCount = 0;
  let groupCount = 0;
  let keptCount = 0;
  for (const part of parts) {
    const tabIds = part.tabIds.filter((id) => movable.has(id));
    if (!tabIds.length) {
      continue;
    }
    tabCount += tabIds.length;
    // Moved to the end first, as grouping keeps tabs where they are.
    steps.push({ type: "moveTabs", tabIds, index: -1 });
    if (part.title !== undefined) {
      steps.push({
        type: "group",
        tabIds,
        title: part.title,
        color: part.color ?? COLORS[groupCount % COLORS.length],
      });
      groupCount++;
      if (part.kept) {
        keptCount++;
      }
    }
  }
  if (!tabCount) {
    return { steps: [], tabCount, groupCount, keptCount };
  }

  const viewTab = target.tabs.find((tab) => tab.id === viewTabId);
  if (viewTab && !viewTab.pinned) {
    const index = target.tabs.filter((tab) => tab.pinned).length;
    steps.unshift({ type: "moveTabs", tabIds: [viewTab.id], index });
  }
  return { steps, tabCount, groupCount, keptCount };
}

/**
 * The layout of the windows a merge changes, for undoing it.
 *
 * @param {LayoutWindow[]} windows
 * @param {browser.tabGroups.TabGroup[]} groups
 * @param {number} targetWindowId
 * @returns {LayoutSnapshot}
 */
export function snapshotLayout(windows, groups, targetWindowId) {
  const target = windows.find((win) => win.id === targetWindowId);
  const involved = windows.filter(
    (win) => win === target || win.incognito === target?.incognito,
  );
  const groupIds = new Set(
    involved.flatMap((win) => win.tabs.map((tab) => tab.groupId)),
  );
  return {
    targetWindowId,
    windows: involved,
    groups: groups
      .filter((group) => groupIds.has(group.id))
      .map(({ id, title, color, collapsed }) => ({
        id,
        title,
        color,
        collapsed,
      })),
  };
}

/**
 * How to put the windows of a snapshot back, skipping tabs closed since.
 * Tabs opened since stay where they are.
 *
 * @param {LayoutSnapshot} snapshot
 * @param {{tabIds: Set<number>, windowIds: Set<number>}} live
 * @returns {RestoreWindow[]}
 */
export function planRestore(snapshot, live) {
  const groupsById = new Map(snapshot.groups.map((group) => [group.id, group]));
  const isTarget = (/** @type {LayoutWindow} */ win) =>
    win.id === snapshot.targetWindowId;
  // The target goes last, after the tabs of other windows have left it.
  const ordered = [
    ...snapshot.windows.filter((win) => !isTarget(win)),
    ...snapshot.windows.filter(isTarget),
  ];
  return ordered.flatMap((win) => {
    const tabs = win.tabs.filter((tab) => live.tabIds.has(tab.id));
    if (!tabs.length) {
      return [];
    }
    /** @type {Map<number, number[]>} */
    const members = new Map();
    for (const tab of tabs) {
      if (groupsById.has(tab.groupId)) {
        members.set(tab.groupId, [...(members.get(tab.groupId) ?? []), tab.id]);
      }
    }
    /** @type {RestoreWindow} */
    const result = {
      windowId: live.windowIds.has(win.id) ? win.id : undefined,
      createData: windowCreateData(win),
      pinnedTabIds: tabs.filter((tab) => tab.pinned).map((tab) => tab.id),
      unpinnedTabIds: tabs.filter((tab) => !tab.pinned).map((tab) => tab.id),
      groups: [...members].map(([groupId, tabIds]) => {
        const { title, color, collapsed } = /** @type {SavedGroup} */ (
          groupsById.get(groupId)
        );
        return { tabIds, title, color, collapsed };
      }),
    };
    return [result];
  });
}

/**
 * `windows.create()` rejects a position or size unless the state is normal.
 *
 * @param {LayoutWindow} win
 * @returns {WindowCreateData}
 */
export function windowCreateData({ incognito, geometry }) {
  const { state, left, top, width, height } = geometry;
  if (state && state !== "normal") {
    return { incognito, state };
  }
  return { incognito, left, top, width, height };
}
