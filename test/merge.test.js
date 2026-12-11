import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canMergeWindows,
  planMerge,
  planMirror,
  planRestore,
  planWindowMerge,
  snapshotLayout,
  windowCreateData,
} from "../view/lib/merge.js";

/**
 * @param {number} id
 * @param {Array<number | [number, {pinned?: boolean, groupId?: number}]>} tabs
 */
function win(id, tabs, { incognito = false } = {}) {
  return {
    id,
    incognito,
    geometry: { state: "normal", left: 0, top: 0, width: 800, height: 600 },
    tabs: tabs.map((tab) => {
      const [tabId, props] = Array.isArray(tab) ? tab : [tab, {}];
      return { id: tabId, pinned: false, groupId: -1, ...props };
    }),
  };
}

const pinned = { pinned: true };

test("planMerge", async (t) => {
  const cases = [
    {
      name: "single window",
      windows: [win(1, [10, 11])],
      options: { targetWindowId: 1, viewTabId: 11 },
      expected: [{ type: "moveTabs", tabIds: [11], index: 0 }],
    },
    {
      name: "unknown target",
      windows: [win(1, [10])],
      options: { targetWindowId: 9 },
      expected: [],
    },
    {
      name: "view tab moves after pinned tabs",
      windows: [win(1, [[10, pinned], 11, 12])],
      options: { targetWindowId: 1, viewTabId: 12 },
      expected: [{ type: "moveTabs", tabIds: [12], index: 1 }],
    },
    {
      name: "pinned view tab stays",
      windows: [win(1, [[10, pinned], 11])],
      options: { targetWindowId: 1, viewTabId: 10 },
      expected: [],
    },
    {
      name: "other windows in order",
      windows: [win(1, [10, 11]), win(2, [20]), win(3, [30, 31])],
      options: { targetWindowId: 2 },
      expected: [
        { type: "moveTabs", tabIds: [10, 11], index: -1 },
        { type: "moveTabs", tabIds: [30, 31], index: -1 },
      ],
    },
    {
      name: "pinned tabs go after the target's pinned tabs",
      windows: [
        win(1, [[10, pinned], 11]),
        win(2, [[20, pinned], [21, pinned], 22]),
        win(3, [[30, pinned]]),
      ],
      options: { targetWindowId: 1 },
      expected: [
        { type: "moveTabs", tabIds: [20, 21], index: 1 },
        { type: "moveTabs", tabIds: [22], index: -1 },
        { type: "moveTabs", tabIds: [30], index: 3 },
      ],
    },
    {
      name: "existing groups move whole, between ungrouped runs",
      windows: [
        win(1, [10]),
        win(2, [20, [21, { groupId: 5 }], [22, { groupId: 5 }], 23]),
      ],
      options: { targetWindowId: 1 },
      expected: [
        { type: "moveTabs", tabIds: [20], index: -1 },
        { type: "moveGroup", groupId: 5 },
        { type: "moveTabs", tabIds: [23], index: -1 },
      ],
    },
    {
      name: "private windows stay separate",
      windows: [win(1, [10]), win(2, [20], { incognito: true }), win(3, [30])],
      options: { targetWindowId: 1 },
      expected: [{ type: "moveTabs", tabIds: [30], index: -1 }],
    },
    {
      name: "as groups: every window's ungrouped tabs, except the view tab",
      windows: [win(1, [10, 11, 12]), win(2, [20, 21])],
      options: { targetWindowId: 1, viewTabId: 11, asGroups: true },
      expected: [
        { type: "moveTabs", tabIds: [11], index: 0 },
        { type: "group", tabIds: [10, 12], title: "Window 1", color: "blue" },
        { type: "group", tabIds: [20, 21], title: "Window 2", color: "purple" },
      ],
    },
    {
      name: "as groups: existing groups and pinned tabs are kept",
      windows: [
        win(1, [[10, { groupId: 4 }]]),
        win(2, [[20, pinned], [21, { groupId: 5 }], 22, 23]),
      ],
      options: { targetWindowId: 1, asGroups: true },
      expected: [
        { type: "moveTabs", tabIds: [20], index: 0 },
        { type: "moveGroup", groupId: 5 },
        { type: "group", tabIds: [22, 23], title: "Window 2", color: "blue" },
      ],
    },
    {
      name: "only: other tabs and windows without any stay",
      windows: [win(1, [10]), win(2, [20, 21, 22]), win(3, [30])],
      options: { targetWindowId: 1, only: new Set([20, 22]) },
      expected: [{ type: "moveTabs", tabIds: [20, 22], index: -1 }],
    },
    {
      name: "only: whole groups move, tabs of partial groups on their own",
      windows: [
        win(1, [10]),
        win(2, [
          [20, { groupId: 5 }],
          [21, { groupId: 5 }],
          [22, { groupId: 6 }],
          [23, { groupId: 6 }],
        ]),
      ],
      options: { targetWindowId: 1, only: new Set([20, 21, 22]) },
      expected: [
        { type: "moveGroup", groupId: 5 },
        { type: "moveTabs", tabIds: [22], index: -1 },
      ],
    },
    {
      name: "only, as groups: the target's other tabs stay ungrouped",
      windows: [win(1, [10, 11, [12, { groupId: 4 }]]), win(2, [20, 21])],
      options: {
        targetWindowId: 1,
        asGroups: true,
        only: new Set([11, 12, 21]),
      },
      expected: [
        { type: "group", tabIds: [11], title: "Window 1", color: "blue" },
        { type: "group", tabIds: [21], title: "Window 2", color: "purple" },
      ],
    },
  ];
  for (const { name, windows, options, expected } of cases) {
    await t.test(name, () => {
      const plan = planMerge(windows, { asGroups: false, ...options });
      assert.deepEqual(plan.steps, expected);
    });
  }
});

test("planMerge counts merged windows, tabs, and groups", async (t) => {
  const windows = [
    win(1, [10]),
    win(2, [[20, { groupId: 5 }], 21]),
    win(3, [[30, pinned]]),
  ];
  const cases = [
    {
      name: "all tabs",
      asGroups: false,
      expected: { windowCount: 2, tabCount: 3, groupCount: 1 },
    },
    {
      name: "all tabs, as groups",
      asGroups: true,
      expected: { windowCount: 2, tabCount: 3, groupCount: 2 },
    },
    {
      name: "only some tabs",
      asGroups: true,
      only: new Set([21]),
      expected: { windowCount: 1, tabCount: 1, groupCount: 1 },
    },
  ];
  for (const { name, asGroups, only, expected } of cases) {
    await t.test(name, () => {
      const plan = planMerge(windows, { targetWindowId: 1, asGroups, only });
      assert.deepEqual(
        {
          windowCount: plan.windowCount,
          tabCount: plan.tabCount,
          groupCount: plan.groupCount,
        },
        expected,
      );
    });
  }
});

test("canMergeWindows", async (t) => {
  const windows = [
    win(1, [10]),
    win(2, [20]),
    win(3, [30], { incognito: true }),
    win(4, [40], { incognito: true }),
  ];
  const cases = [
    { name: "normal into normal", source: 1, target: 2, expected: true },
    { name: "private into private", source: 3, target: 4, expected: true },
    { name: "into itself", source: 1, target: 1, expected: false },
    { name: "normal into private", source: 1, target: 3, expected: false },
    { name: "private into normal", source: 3, target: 1, expected: false },
    { name: "unknown source", source: 9, target: 1, expected: false },
    { name: "unknown target", source: 1, target: 9, expected: false },
  ];
  for (const { name, source, target, expected } of cases) {
    await t.test(name, () => {
      assert.equal(canMergeWindows(windows, source, target), expected);
    });
  }
});

test("planWindowMerge", async (t) => {
  const windows = [
    win(1, [[10, { groupId: 4 }]]),
    win(2, [[20, pinned], 21, [22, { groupId: 5 }], 23]),
    win(3, [[30, pinned], 31]),
    win(4, [40], { incognito: true }),
  ];
  const groups = [
    { id: 4, windowId: 1, title: "Other", color: "red", collapsed: false },
    { id: 5, windowId: 2, title: "Work", color: "blue", collapsed: true },
  ];
  const cases = [
    {
      name: "only the source moves, pinned tabs after the target's",
      source: 2,
      target: 3,
      expected: {
        steps: [
          { type: "moveTabs", tabIds: [20], index: 1 },
          { type: "moveTabs", tabIds: [21], index: -1 },
          { type: "moveGroup", groupId: 5 },
          { type: "moveTabs", tabIds: [23], index: -1 },
        ],
        windowCount: 1,
        tabCount: 4,
        groupCount: 1,
        snapshot: {
          targetWindowId: 3,
          windows: [windows[1], windows[2]],
          groups: [{ id: 5, title: "Work", color: "blue", collapsed: true }],
        },
      },
    },
    {
      name: "other privacy does nothing",
      source: 4,
      target: 1,
      expected: {
        steps: [],
        windowCount: 0,
        tabCount: 0,
        groupCount: 0,
        snapshot: { targetWindowId: 1, windows: [], groups: [] },
      },
    },
    {
      name: "only a pinned tab, after the target's pinned tabs",
      source: 2,
      target: 3,
      only: new Set([20]),
      expected: {
        steps: [{ type: "moveTabs", tabIds: [20], index: 1 }],
        windowCount: 1,
        tabCount: 1,
        groupCount: 0,
        snapshot: {
          targetWindowId: 3,
          windows: [windows[1], windows[2]],
          groups: [{ id: 5, title: "Work", color: "blue", collapsed: true }],
        },
      },
    },
    {
      name: "only the tab of a single-tab group, which moves along",
      source: 2,
      target: 1,
      only: new Set([22]),
      expected: {
        steps: [{ type: "moveGroup", groupId: 5 }],
        windowCount: 1,
        tabCount: 1,
        groupCount: 1,
        snapshot: {
          targetWindowId: 1,
          windows: [windows[0], windows[1]],
          groups: [
            { id: 4, title: "Other", color: "red", collapsed: false },
            { id: 5, title: "Work", color: "blue", collapsed: true },
          ],
        },
      },
    },
  ];
  for (const { name, source, target, only, expected } of cases) {
    await t.test(name, () => {
      const plan = planWindowMerge(windows, groups, {
        sourceWindowId: source,
        targetWindowId: target,
        only,
      });
      assert.deepEqual(plan, { targetWindowId: target, ...expected });
    });
  }
});

test("planMirror", async (t) => {
  const windows = [
    win(1, [[10, pinned], 11, 12]),
    win(2, [20, [21, { groupId: 5 }]]),
    win(3, [30], { incognito: true }),
  ];
  const cases = [
    {
      name: "parts become groups at the end, colors in turn",
      parts: [
        { tabIds: [21, 11], title: "a.com" },
        { tabIds: [20], title: "b.com" },
      ],
      expected: {
        steps: [
          { type: "moveTabs", tabIds: [21, 11], index: -1 },
          { type: "group", tabIds: [21, 11], title: "a.com", color: "blue" },
          { type: "moveTabs", tabIds: [20], index: -1 },
          { type: "group", tabIds: [20], title: "b.com", color: "purple" },
        ],
        tabCount: 3,
        groupCount: 2,
        keptCount: 0,
      },
    },
    {
      name: "given color is kept, kept groups are counted",
      parts: [
        { tabIds: [21], title: "Work", color: "red", kept: true },
        { tabIds: [20], title: "Window 2" },
      ],
      expected: {
        steps: [
          { type: "moveTabs", tabIds: [21], index: -1 },
          { type: "group", tabIds: [21], title: "Work", color: "red" },
          { type: "moveTabs", tabIds: [20], index: -1 },
          { type: "group", tabIds: [20], title: "Window 2", color: "purple" },
        ],
        tabCount: 2,
        groupCount: 2,
        keptCount: 1,
      },
    },
    {
      name: "untitled part is moved without a group",
      parts: [{ tabIds: [20] }],
      expected: {
        steps: [{ type: "moveTabs", tabIds: [20], index: -1 }],
        tabCount: 1,
        groupCount: 0,
        keptCount: 0,
      },
    },
    {
      name: "pinned, private, closed, and view tabs stay",
      viewTabId: 12,
      parts: [{ tabIds: [10, 30, 99, 12], title: "x" }],
      expected: { steps: [], tabCount: 0, groupCount: 0, keptCount: 0 },
    },
    {
      name: "view tab moves after pinned tabs",
      viewTabId: 12,
      parts: [{ tabIds: [20], title: "x" }],
      expected: {
        steps: [
          { type: "moveTabs", tabIds: [12], index: 1 },
          { type: "moveTabs", tabIds: [20], index: -1 },
          { type: "group", tabIds: [20], title: "x", color: "blue" },
        ],
        tabCount: 1,
        groupCount: 1,
        keptCount: 0,
      },
    },
  ];
  for (const { name, viewTabId, parts, expected } of cases) {
    await t.test(name, () => {
      const options = { targetWindowId: 1, viewTabId };
      assert.deepEqual(planMirror(windows, parts, options), expected);
    });
  }
});

test("snapshotLayout keeps the target's privacy and their groups", () => {
  const windows = [
    win(1, [[10, { groupId: 4 }]]),
    win(2, [[20, { groupId: 5 }]], { incognito: true }),
  ];
  const groups = [
    { id: 4, windowId: 1, title: "Work", color: "red", collapsed: true },
    { id: 5, windowId: 2, title: "", color: "blue", collapsed: false },
  ];
  assert.deepEqual(snapshotLayout(windows, groups, 1), {
    targetWindowId: 1,
    windows: [windows[0]],
    groups: [{ id: 4, title: "Work", color: "red", collapsed: true }],
  });
});

test("planRestore", async (t) => {
  const snapshot = {
    targetWindowId: 1,
    windows: [
      win(1, [10, 11]),
      win(2, [[20, pinned], [21, { groupId: 5 }], [22, { groupId: 5 }], 23]),
      win(3, [30]),
    ],
    groups: [{ id: 5, title: "Work", color: "red", collapsed: true }],
  };
  const window2 = {
    windowId: undefined,
    createData: windowCreateData(snapshot.windows[1]),
    pinnedTabIds: [20],
    unpinnedTabIds: [21, 22, 23],
    groups: [
      { tabIds: [21, 22], title: "Work", color: "red", collapsed: true },
    ],
  };
  const window3 = {
    windowId: undefined,
    createData: windowCreateData(snapshot.windows[2]),
    pinnedTabIds: [],
    unpinnedTabIds: [30],
    groups: [],
  };
  const target = {
    windowId: 1,
    createData: windowCreateData(snapshot.windows[0]),
    pinnedTabIds: [],
    unpinnedTabIds: [10, 11],
    groups: [],
  };
  const all = [10, 11, 20, 21, 22, 23, 30];
  const cases = [
    {
      name: "all tabs open, target last",
      tabIds: all,
      expected: [window2, window3, target],
    },
    {
      name: "tabs opened since are ignored",
      tabIds: [...all, 40, 41],
      expected: [window2, window3, target],
    },
    {
      name: "closed tabs are skipped",
      tabIds: [10, 11, 20, 22, 23, 30],
      expected: [
        {
          ...window2,
          unpinnedTabIds: [22, 23],
          groups: [{ ...window2.groups[0], tabIds: [22] }],
        },
        window3,
        target,
      ],
    },
    {
      name: "window without open tabs is not recreated",
      tabIds: [10, 11, 20, 21, 22, 23],
      expected: [window2, target],
    },
    {
      name: "open source window is reused",
      tabIds: all,
      windowIds: [1, 3],
      expected: [window2, { ...window3, windowId: 3 }, target],
    },
    {
      name: "closed target window is recreated",
      tabIds: all,
      windowIds: [],
      expected: [window2, window3, { ...target, windowId: undefined }],
    },
  ];
  for (const { name, tabIds, windowIds = [1], expected } of cases) {
    await t.test(name, () => {
      const live = { tabIds: new Set(tabIds), windowIds: new Set(windowIds) };
      assert.deepEqual(planRestore(snapshot, live), expected);
    });
  }
});

test("windowCreateData", async (t) => {
  const geometry = { left: 1, top: 2, width: 3, height: 4 };
  const cases = [
    {
      name: "normal keeps position and size",
      state: "normal",
      expected: { incognito: false, ...geometry },
    },
    {
      name: "maximized drops position and size",
      state: "maximized",
      expected: { incognito: false, state: "maximized" },
    },
  ];
  for (const { name, state, expected } of cases) {
    await t.test(name, () => {
      const data = windowCreateData({
        id: 1,
        incognito: false,
        geometry: { state, ...geometry },
        tabs: [],
      });
      assert.deepEqual(data, expected);
    });
  }
});
