import {
  addKeyword,
  AUDIO_KEYWORD,
  isAudioTab,
  closableTabs,
  countDuplicates,
  DUPLICATE_KEYWORD,
  cleanUpStep,
  filterTabs,
  planCleanup,
} from "./lib/filter.js";
import {
  countUrls,
  defaultGroupBy,
  domainOptions,
  GROUPINGS,
  groupTabs,
  PER_WINDOW_GROUPINGS,
  UNGROUPED_BY,
  SORTERS,
  windowLabel,
} from "./lib/grouping.js";
import { displayUrl, duplicateKey } from "./lib/url.js";
import { assignColumns, columnCount, rankTabs } from "./lib/layout.js";
import { canMergeWindows, planMerge, planMirror } from "./lib/merge.js";
import { preserveFocus } from "./focus.js";
import { hasChoice, readChoice, readFlag } from "./lib/settings.js";
import {
  el,
  LABEL_MODES,
  PINNED_MODES,
  renderCleanUpStep,
  favicon,
  muteButton,
  renderColumns,
  renderEmpty,
} from "./render.js";
import {
  closeTabs,
  closeTabsForUndo,
  focusTab,
  loadTabData,
  onTabDataChanged,
  prepareMerge,
  prepareMirror,
  prepareTabMove,
  prepareWindowMerge,
  runMerge,
  restoreTabs,
  setMuted,
  showMovedView,
  undoMerge,
  VIEW_URL,
} from "./tabs.js";

const COLUMN_MIN_WIDTH = 300;
const RELOAD_DELAY = 100;
/** Reload at least this often during a steady stream of tab events. */
const RELOAD_MAX_WAIT = 1000;
/** Search results are announced once typing pauses, then cleared. */
const STATUS_DELAY = 500;
const STATUS_DURATION = 5000;
/** Keep in sync with `::view-transition-group(*)` in view.css. */
const MERGE_DURATION = 500;
/** `sessionStorage` key of the layout before the last merge. */
const UNDO_KEY = "mergeUndo";
/** `sessionStorage` key of the session IDs of tabs the last clean-up closed. */
const CLEAN_UP_UNDO_KEY = "cleanUpUndo";
/** Identifies drags of window cards, as other drags carry no such type. */
const WINDOW_DRAG_TYPE = "application/x-crosstab-window";
const TAB_DRAG_TYPE = "application/x-crosstab-tab";

const state = {
  groupBy: readChoice(localStorage, "groupBy", Object.keys(GROUPINGS)),
  ungroupedBy: readChoice(localStorage, "ungroupedBy", UNGROUPED_BY),
  sortBy: readChoice(localStorage, "sortBy", Object.keys(SORTERS)),
  label: readChoice(localStorage, "label", LABEL_MODES),
  pinnedTabs: readChoice(localStorage, "pinnedTabs", PINNED_MODES),
  markUnloaded: readFlag(localStorage, "markUnloaded", true),
  query: "",
  /** @type {Set<string>} IDs of expanded buckets. */
  expanded: new Set(),
  /** @type {{groupBy: string, ungroupedBy: string, columns: string[][], ranks: Map<number, number>} | null} */
  layout: null,
  /** @type {MirrorPart[]} The shown buckets, for "Mirror grouping". */
  mirrorParts: [],
  /** @type {Set<number> | null} The tabs matching the search, if any. */
  matching: null,
  /** @type {TabData} */
  data: {
    tabs: [],
    layout: [],
    windowOrder: new Map(),
    currentWindowId: -1,
    tabGroups: new Map(),
    urlCounts: new Map(),
  },
};

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function byId(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Missing <${type.name}> with ID "${id}"`);
  }
  return element;
}

const $cards = byId("cards", HTMLElement);
const $tabCount = byId("tab-count", HTMLElement);
const $duplicates = byId("duplicates", HTMLButtonElement);
const $audio = byId("audio", HTMLButtonElement);
const $audioMenu = byId("audio-menu", HTMLElement);
const $audioMenuItems = byId("audio-menu-items", HTMLElement);
const $audioMuteAll = byId("audio-mute-all", HTMLButtonElement);
const $audioShowList = byId("audio-show-list", HTMLButtonElement);
const $cleanUpDialog = byId("clean-up-dialog", HTMLDialogElement);
const $cleanUpProgress = byId("clean-up-progress", HTMLElement);
const $cleanUpSteps = byId("clean-up-steps", HTMLElement);
const $cleanUpList = byId("clean-up-list", HTMLElement);
const $cleanUpConfirm = byId("clean-up-confirm", HTMLButtonElement);
const $cleanUpSkip = byId("clean-up-skip", HTMLButtonElement);
const $cleanUpCancel = byId("clean-up-cancel", HTMLButtonElement);
const $cleanUpShowList = byId("clean-up-show-list", HTMLButtonElement);
const $undoCleanUp = byId("undo-clean-up", HTMLButtonElement);
const $searchStatus = byId("search-status", HTMLElement);
const $search = byId("search", HTMLInputElement);
const $searchClear = byId("search-clear", HTMLButtonElement);
const $groupBy = byId("group-by", HTMLSelectElement);
const $ungroupedBy = byId("ungrouped-by", HTMLSelectElement);
const $ungroupedByLabel = byId("ungrouped-by-label", HTMLLabelElement);
const $sortBy = byId("sort-by", HTMLSelectElement);
const $suggestions = byId("search-suggestions", HTMLDataListElement);
const $label = byId("label", HTMLSelectElement);
const $pinnedTabs = byId("pinned-tabs", HTMLSelectElement);
const $markUnloaded = byId("mark-unloaded", HTMLInputElement);
const $customize = byId("customize", HTMLButtonElement);
const $customizePanel = byId("customize-panel", HTMLElement);
const $reorganise = byId("reorganise", HTMLButtonElement);
const $reorganiseMenu = byId("reorganise-menu", HTMLElement);
const $merge = byId("merge", HTMLButtonElement);
const $mergeGroups = byId("merge-groups", HTMLButtonElement);
const $mirror = byId("mirror", HTMLButtonElement);
const $undoMerge = byId("undo-merge", HTMLButtonElement);
const $mergeMenu = byId("merge-menu", HTMLElement);
const $mergeMenuTitle = byId("merge-menu-title", HTMLElement);
const $mergeMenuItems = byId("merge-menu-items", HTMLElement);

/** The window card or tab being dragged; cards are not re-rendered meanwhile. */
let drag = /** @type {{windowId: number, tabId?: number} | null} */ (null);
/** Set while merging one window into another, which then renders once, animated. */
let merging = false;
let renderPending = false;
/** Until a grouping is chosen, the first load picks one, without storing it. */
let groupByUnchosen = !hasChoice(
  localStorage,
  "groupBy",
  Object.keys(GROUPINGS),
);
/** The window whose "Merge into" menu is open. */
let mergeMenuSourceId = /** @type {number | null} */ (null);

let latestLoad = 0;
/** @type {(() => void) | null} Passed on to newer loads, e.g. an animated merge. */
let pendingShow = null;
/** @param {() => void} [show] Renders the loaded data. */
async function load(show) {
  const current = ++latestLoad;
  if (show) {
    pendingShow = show;
  }
  let data;
  try {
    data = await loadTabData();
  } catch (error) {
    // E.g. a tab closed mid-load; its removal event triggers the next load.
    console.error(error);
    return;
  }
  // A slower, older load must not overwrite newer data.
  if (current !== latestLoad) {
    return;
  }
  state.data = data;
  if (groupByUnchosen) {
    const groupBy = defaultGroupBy(data.tabs, VIEW_URL);
    if (groupBy) {
      state.groupBy = $groupBy.value = groupBy;
      groupByUnchosen = false;
    }
  }
  updateSuggestions();
  const showNow = pendingShow ?? render;
  pendingShow = null;
  showNow();
}

let pending = 0;
let firstScheduled = 0;
function scheduleLoad() {
  const now = Date.now();
  if (!pending) {
    firstScheduled = now;
  } else if (now - firstScheduled >= RELOAD_MAX_WAIT) {
    return;
  }
  clearTimeout(pending);
  pending = setTimeout(() => {
    pending = 0;
    load();
  }, RELOAD_DELAY);
}

function updateSuggestions() {
  const { tabs, urlCounts } = state.data;
  const suggestions = domainOptions(tabs);
  const duplicates = countDuplicates(tabs, urlCounts);
  if (duplicates) {
    suggestions.unshift([DUPLICATE_KEYWORD, duplicates]);
  }
  const audioTabs = tabs.filter(isAudioTab).length;
  if (audioTabs) {
    suggestions.unshift([AUDIO_KEYWORD, audioTabs]);
  }
  // Skip the rebuild when unchanged, as it would close open suggestions.
  const signature = JSON.stringify(suggestions);
  if ($suggestions.dataset.signature !== signature) {
    $suggestions.dataset.signature = signature;
    // Firefox shows only the label, so it must include the value.
    $suggestions.replaceChildren(
      ...suggestions.map(([value, count]) =>
        el("option", { value, label: `${value} (${count})` }),
      ),
    );
  }
}

function updateMergeButtons() {
  const byWindow = state.groupBy === "window";
  $merge.hidden = !byWindow;
  $mergeGroups.hidden = !byWindow;
  // Tab groups named after a tab's load state would be stale once it loads.
  const unmirrorable = state.groupBy === "loaded";
  $mirror.hidden = byWindow || unmirrorable;
  let disabled;
  if (byWindow) {
    // Window and tab counts are the same either way.
    const plan = planMerge(state.data.layout, {
      targetWindowId: state.data.currentWindowId,
      asGroups: true,
      only: state.matching ?? undefined,
    });
    disabled = plan.windowCount === 0;
    $merge.textContent = mergeSummary(plan, false);
    $mergeGroups.textContent = mergeSummary(plan, true);
  } else if (unmirrorable) {
    disabled = true;
  } else {
    const plan = planMirror(state.data.layout, state.mirrorParts, {
      targetWindowId: state.data.currentWindowId,
    });
    disabled = plan.groupCount === 0;
    $mirror.textContent = mirrorSummary(plan);
  }
  $reorganise.disabled = disabled;
  if (disabled) {
    $reorganiseMenu.hidePopover();
  }
  $undoMerge.hidden = sessionStorage.getItem(UNDO_KEY) === null;
  const undoCount = savedCleanUpUndo().length;
  $undoCleanUp.hidden = !undoCount;
  $undoCleanUp.textContent = `Undo closing ${plural(undoCount, "duplicate")}`;
}

/**
 * @param {Omit<MergePlan, "steps">} plan
 * @param {boolean} asGroups
 */
function mergeSummary({ windowCount, tabCount, groupCount }, asGroups) {
  const windows = plural(windowCount, "window");
  const groups = asGroups ? ` as ${plural(groupCount, "group")}` : "";
  if (state.matching) {
    return `Move ${plural(tabCount, "matching tab")} from ${windows} into this window${groups}`;
  }
  return asGroups
    ? `Move ${windows} (${plural(tabCount, "tab")}) into this window${groups}`
    : `Move ${plural(tabCount, "tab")} from ${windows} into this window`;
}

/** @param {Omit<MirrorPlan, "steps">} plan */
function mirrorSummary({ tabCount, groupCount, keptCount }) {
  if (state.groupBy !== "tabGroup") {
    const grouping = $groupBy.selectedOptions[0].text.toLowerCase();
    return `Group ${plural(tabCount, "tab")} by ${grouping} into ${plural(groupCount, "tab group")} in this window`;
  }
  const ungrouping = $ungroupedBy.selectedOptions[0].text.toLowerCase();
  const newCount = groupCount - keptCount;
  const clauses = [
    ...(keptCount ? [`keeping ${plural(keptCount, "tab group")}`] : []),
    ...(newCount
      ? [
          keptCount
            ? `grouping the other tabs ${ungrouping} into ${plural(newCount, "new one")}`
            : `grouping them ${ungrouping} into ${plural(newCount, "new tab group")}`,
        ]
      : []),
  ];
  return [
    `Move ${plural(tabCount, "tab")} into this window`,
    clauses.join(" and "),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The buckets as tab groups, keeping existing groups' titles and colors.
 *
 * @param {Bucket[]} buckets
 * @returns {MirrorPart[]}
 */
function toMirrorParts(buckets) {
  /** @type {MirrorPart[]} */
  const parts = [];
  for (const bucket of buckets) {
    // Pinned tabs stay where they are.
    if (bucket.id === "pinned") {
      continue;
    }
    const tabIds = bucket.tabs.map((tab) => tab.id);
    if (!bucket.id.startsWith("tabGroup:")) {
      // Without "(Current)" or "(Private)", which would go stale.
      const title = bucket.id.startsWith("window:")
        ? windowLabel(Number(bucket.key), false, {
            windowOrder: state.data.windowOrder,
            currentWindowId: -1,
          })
        : bucket.label;
      parts.push({ tabIds, title });
      continue;
    }
    const group = state.data.tabGroups.get(Number(bucket.key));
    parts.push(
      group
        ? { tabIds, title: group.title ?? "", color: group.color, kept: true }
        : { tabIds },
    );
  }
  return parts;
}

/**
 * @param {number} count
 * @param {string} noun
 */
function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** @param {boolean} asGroups */
async function mergeWindows(asGroups) {
  const plan = await prepareMerge(asGroups, state.matching ?? undefined);
  if (!plan.windowCount || !confirm(`${mergeSummary(plan, asGroups)}?`)) {
    return;
  }
  // Saved first, so a merge that fails halfway can still be undone.
  sessionStorage.setItem(UNDO_KEY, JSON.stringify(plan.snapshot));
  updateMergeButtons();
  await runMerge(plan);
}

async function mirrorGrouping() {
  const plan = await prepareMirror(state.mirrorParts);
  if (!plan.groupCount || !confirm(`${mirrorSummary(plan)}?`)) {
    return;
  }
  sessionStorage.setItem(UNDO_KEY, JSON.stringify(plan.snapshot));
  updateMergeButtons();
  await runMerge(plan);
}

/**
 * Windows the given window can be merged into, in window order.
 *
 * @param {number} sourceId
 */
function mergeTargets(sourceId) {
  const { layout } = state.data;
  return layout.filter((win) => canMergeWindows(layout, sourceId, win.id));
}

/** @param {number} windowId */
function windowName(windowId) {
  return `Window ${(state.data.windowOrder.get(windowId) ?? 0) + 1}`;
}

/**
 * @param {number} sourceId
 * @param {number} targetId
 */
async function mergeWindowInto(sourceId, targetId) {
  const plan = await prepareWindowMerge(sourceId, targetId);
  if (!plan.windowCount) {
    // E.g. a window closed meanwhile.
    scheduleLoad();
    return;
  }
  const groups = plan.groupCount ? `, ${plural(plan.groupCount, "group")}` : "";
  const question = `Move ${windowName(sourceId)} (${plural(plan.shownTabCount, "tab")}${groups}) into ${windowName(targetId)}?`;
  if (!confirm(question)) {
    return;
  }
  sessionStorage.setItem(UNDO_KEY, JSON.stringify(plan.snapshot));
  updateMergeButtons();
  // Rendered once at the end, rather than in steps as tabs move.
  merging = true;
  try {
    await runMerge(plan);
  } finally {
    merging = false;
    renderPending = false;
    // Superseded by the load below.
    clearTimeout(pending);
    pending = 0;
  }
  if (canAnimate()) {
    await showMovedView(plan);
    await load(() => animateMerge(sourceId, targetId, renderFresh));
  } else {
    // First, so a moved view never shows the cards from before the merge.
    await load(renderFresh);
    await showMovedView(plan);
  }
}

/** Like view.css, animate only without a reduced-motion preference. */
function canAnimate() {
  return (
    "startViewTransition" in document &&
    matchMedia("(prefers-reduced-motion: no-preference)").matches
  );
}

/**
 * Runs the update as a view transition in which the source card flows into
 * the target card, and the other cards slide to their new places.
 *
 * @param {number} sourceId
 * @param {number} targetId
 * @param {() => void} update
 */
function animateMerge(sourceId, targetId, update) {
  const $source = $cards.querySelector(`.card[data-window-id="${sourceId}"]`);
  if (!canAnimate() || !($source instanceof HTMLElement)) {
    update();
    return;
  }
  const from = $source.getBoundingClientRect();
  $source.style.viewTransitionName = "merge-source";
  const transition = document.startViewTransition(update);
  transition.ready
    .then(() => {
      const to = $cards
        .querySelector(`.card[data-window-id="${targetId}"]`)
        ?.getBoundingClientRect();
      if (!to) {
        return;
      }
      const timing = {
        duration: MERGE_DURATION,
        easing: "ease-in-out",
        fill: /** @type {const} */ ("both"),
      };
      document.documentElement.animate(
        {
          transform: [
            `translate(${from.left}px, ${from.top}px)`,
            `translate(${to.left}px, ${to.top}px)`,
          ],
          width: [`${from.width}px`, `${to.width}px`],
          height: [`${from.height}px`, `${to.height}px`],
        },
        { ...timing, pseudoElement: "::view-transition-group(merge-source)" },
      );
      document.documentElement.animate(
        { opacity: [1, 0] },
        { ...timing, pseudoElement: "::view-transition-old(merge-source)" },
      );
    })
    // E.g. skipped because the page is hidden; the update still applies.
    .catch(() => {});
}

async function undoLastMerge() {
  const saved = sessionStorage.getItem(UNDO_KEY);
  if (saved === null) {
    return;
  }
  sessionStorage.removeItem(UNDO_KEY);
  updateMergeButtons();
  await undoMerge(JSON.parse(saved));
}

/** @param {unknown} error */
function reportError(error) {
  console.error(error);
  scheduleLoad();
}

/**
 * A tab may be gone by the time it is clicked; reload to drop it.
 *
 * @template T
 * @param {(arg: T) => Promise<void>} action
 * @returns {(arg: T) => void}
 */
function orReload(action) {
  return (arg) => {
    action(arg).catch(scheduleLoad);
  };
}

const toggleMute = orReload((/** @type {TabInfo} */ tab) =>
  setMuted([tab], !tab.muted),
);

/** Counts all tabs, not only those shown, so a search doesn't hide it. */
function renderAudio() {
  const audioTabs = state.data.tabs.filter(isAudioTab);
  const muted = audioTabs.filter((tab) => tab.muted).length;
  const playing = audioTabs.length - muted;
  $audio.hidden = !audioTabs.length;
  if (!audioTabs.length) {
    $audioMenu.hidePopover();
  }
  $audio.textContent = [
    playing || !muted ? `${playing} playing` : "",
    muted ? `${muted} muted` : "",
  ]
    .filter(Boolean)
    .join(", ");
  $audio.classList.toggle("muted", !playing);
  $audio.title = "Show tabs playing audio";
  $audioMuteAll.hidden = !playing;
  preserveFocus($audioMenuItems, () =>
    $audioMenuItems.replaceChildren(...audioTabs.map(audioMenuItem)),
  );
}

/** @param {TabInfo} tab */
function audioMenuItem(tab) {
  const $open = el(
    "button",
    {
      type: "button",
      className: "audio-open",
      title: `Go to ${tab.title || tab.url}`,
    },
    favicon(tab),
    el(
      "span",
      { className: "label" },
      el("span", { className: "title", textContent: tab.title || tab.url }),
      el("span", { className: "url", textContent: displayUrl(tab.url) }),
    ),
  );
  $open.dataset.focusKey = `audio-open:${tab.id}`;
  $open.addEventListener("click", () => {
    $audioMenu.hidePopover();
    orReload(focusTab)(tab);
  });
  const $mute = muteButton(tab, toggleMute);
  $mute.dataset.focusKey = `audio-mute:${tab.id}`;
  return el("div", { className: "audio-item" }, $open, $mute);
}

function closePinned() {
  return state.pinnedTabs === "allow";
}

/** @param {TabInfo} tab */
function closeCopies(tab) {
  openCleanUp([duplicateKey(tab.url)]);
}

/** The duplicated URLs the clean-up dialog steps through. */
const cleanUp = {
  /** @type {string[]} By `duplicateKey()`. */
  keys: [],
  index: 0,
  /** @type {Map<string, number>} The copy the user picked to keep, per URL. */
  picks: new Map(),
  /** @type {Set<number>} Closing, but maybe not yet gone from `state.data`. */
  closing: new Set(),
  /** Tabs closed since the dialog opened. */
  closed: 0,
  /** @type {string | null} */
  shownKey: null,
  /** Closes run in turn, so each finds its own recently closed sessions. */
  queue: Promise.resolve(),
};

/** The tabs shown on the page, i.e. matching the search. */
function shownTabs() {
  return filterTabs(state.data.tabs, state.query, state.data.urlCounts);
}

/** @param {string[]} keys */
function openCleanUp(keys) {
  Object.assign(cleanUp, { keys, index: 0, closed: 0, shownKey: null });
  cleanUp.picks.clear();
  cleanUp.closing.clear();
  if (!currentCleanUpStep()) {
    return;
  }
  $cleanUpDialog.showModal();
  showCleanUpStep();
  $cleanUpConfirm.focus();
}

/**
 * The step for the current URL, from the current tabs; skips URLs that no
 * longer have copies to close.
 */
function currentCleanUpStep() {
  while (cleanUp.index < cleanUp.keys.length) {
    const key = cleanUp.keys[cleanUp.index];
    const copies = shownTabs().filter(
      (tab) => duplicateKey(tab.url) === key && !cleanUp.closing.has(tab.id),
    );
    const step = cleanUpStep(
      copies,
      closePinned(),
      cleanUp.picks.get(key),
      state.data.viewTabId,
    );
    if (step) {
      return { key, copies, step };
    }
    cleanUp.index++;
  }
  return null;
}

function showCleanUpStep() {
  const current = currentCleanUpStep();
  if (!current) {
    $cleanUpDialog.close();
    return;
  }
  const { key, copies, step } = current;
  const { keys, index } = cleanUp;
  $cleanUpProgress.textContent =
    keys.length === 1 ? "Duplicate tabs" : `Duplicate tabs ${index + 1}`;
  $cleanUpSteps.hidden = keys.length === 1;
  $cleanUpSteps.replaceChildren(
    ...keys.map((_, i) => {
      const segment = document.createElement("span");
      segment.className = i < index ? "done" : i === index ? "current" : "";
      return segment;
    }),
  );
  const buckets = groupTabs(
    [step.keep, ...step.kept, ...step.close],
    {
      groupBy: state.groupBy,
      sortBy: state.sortBy,
      ungroupedBy: state.ungroupedBy,
    },
    state.data,
  );
  preserveFocus($cleanUpList, () =>
    $cleanUpList.replaceChildren(
      ...renderCleanUpStep(buckets, step, {
        context: state.data,
        markUnloaded: state.markUnloaded,
        cannotKeep: (tab) =>
          step.keep.id === state.data.viewTabId
            ? "This Crosstab tab stays open"
            : // Only pinned copies, which stay open, would be left to close.
              cleanUpStep(copies, closePinned(), tab.id) === null
              ? "Pinned tabs are kept open, see Customize"
              : null,
        onKeep: (tab) => {
          cleanUp.picks.set(key, tab.id);
          showCleanUpStep();
        },
        onClose: (tab) => {
          cleanUp.closing.add(tab.id);
          showCleanUpStep();
          closeForUndo([tab]);
        },
      }),
    ),
  );
  $cleanUpConfirm.textContent = `Close ${plural(step.close.length, "tab")}`;
  $cleanUpSkip.hidden = index === keys.length - 1;
  $cleanUpCancel.textContent = cleanUp.closed ? "Done" : "Cancel";
  highlightCleanUpStep(key !== cleanUp.shownKey);
  cleanUp.shownKey = key;
}

function skipCleanUpStep() {
  cleanUp.index++;
  showCleanUpStep();
}

function closeCleanUpStep() {
  const current = currentCleanUpStep();
  if (current) {
    for (const tab of current.step.close) {
      cleanUp.closing.add(tab.id);
    }
    closeForUndo(current.step.close);
  }
  skipCleanUpStep();
}

/**
 * Closes the tabs, adding them to what "Undo" restores; the first close since
 * the dialog opened replaces the previous undo.
 *
 * @param {TabInfo[]} tabs
 */
function closeForUndo(tabs) {
  const first = cleanUp.closed === 0;
  cleanUp.closed += tabs.length;
  cleanUp.queue = cleanUp.queue
    .then(async () => {
      const sessionIds = await closeTabsForUndo(tabs);
      const saved = first ? [] : savedCleanUpUndo();
      sessionStorage.setItem(
        CLEAN_UP_UNDO_KEY,
        JSON.stringify([...saved, ...sessionIds]),
      );
      updateMergeButtons();
    })
    .catch(reportError);
}

/** @returns {string[]} Session IDs, in closing order. */
function savedCleanUpUndo() {
  return JSON.parse(sessionStorage.getItem(CLEAN_UP_UNDO_KEY) ?? "[]");
}

async function undoCleanUp() {
  const sessionIds = savedCleanUpUndo();
  sessionStorage.removeItem(CLEAN_UP_UNDO_KEY);
  updateMergeButtons();
  const restored = await restoreTabs(sessionIds);
  announce(
    restored < sessionIds.length
      ? `Reopened ${restored} of ${plural(sessionIds.length, "tab")}`
      : `Reopened ${plural(restored, "tab")}`,
  );
}

/** @param {string} bucketId */
function toggleExpanded(bucketId) {
  if (!state.expanded.delete(bucketId)) {
    state.expanded.add(bucketId);
  }
  render();
}

/** @param {Node[]} nodes */
function showCards(nodes) {
  preserveFocus($cards, () => $cards.replaceChildren(...nodes));
  if ($cleanUpDialog.open) {
    // Tabs may have changed; also re-highlights the rows.
    showCleanUpStep();
  }
}

/**
 * Marks the rows of the tabs the clean-up dialog shows.
 *
 * @param {boolean} [scroll] Whether to scroll the first into view.
 */
function highlightCleanUpStep(scroll = false) {
  for (const row of $cards.querySelectorAll(".clean-up-highlight")) {
    row.classList.remove("clean-up-highlight");
  }
  const current = $cleanUpDialog.open ? currentCleanUpStep() : null;
  const step = current?.step;
  const rows = (step ? [step.keep, ...step.kept, ...step.close] : []).flatMap(
    (tab) =>
      $cards
        .querySelector(`[data-focus-key="open:${tab.id}"]`)
        ?.closest("li") ?? [],
  );
  for (const row of rows) {
    row.classList.add("clean-up-highlight");
  }
  if (scroll) {
    rows[0]?.scrollIntoView({ block: "nearest" });
  }
}

/** Whether keyboard focus is in the cards; clicks focus buttons on some OSes. */
function cardsFocused() {
  return $cards.querySelector(":focus-visible") !== null;
}

/**
 * While the pointer or keyboard focus is in the cards, cards keep their column
 * and rows their order, so a target never moves under the pointer or caret.
 */
function render({ fresh = false } = {}) {
  // Replacing the dragged card or tab would end the drag without a `dragend`.
  if (drag !== null || merging) {
    renderPending = true;
    return;
  }
  const { data, groupBy, sortBy, expanded } = state;
  const ungroupedBy = groupBy === "tabGroup" ? state.ungroupedBy : "none";
  $ungroupedByLabel.hidden = groupBy !== "tabGroup";
  $cards.dataset.groupBy = groupBy;
  const gap = parseFloat(getComputedStyle($cards).columnGap) || 0;
  const count = columnCount($cards.clientWidth, COLUMN_MIN_WIDTH, gap);
  const previous =
    !fresh &&
    ($cards.matches(":hover") || cardsFocused()) &&
    state.layout?.groupBy === groupBy &&
    state.layout.ungroupedBy === ungroupedBy &&
    state.layout.columns.length === count
      ? state.layout
      : null;

  const tabs = filterTabs(data.tabs, state.query, data.urlCounts);
  const buckets = groupTabs(
    tabs,
    { groupBy, sortBy, ungroupedBy, ranks: previous?.ranks },
    data,
  );
  state.mirrorParts = toMirrorParts(buckets);
  state.matching = state.query ? new Set(tabs.map((tab) => tab.id)) : null;
  updateMergeButtons();
  renderAudio();
  const duplicates = countDuplicates(tabs, data.urlCounts);
  const windows = new Set(tabs.map((tab) => tab.windowId)).size;
  const groups = new Set(
    tabs.map((tab) => tab.groupId).filter((id) => data.tabGroups.has(id)),
  ).size;
  $tabCount.textContent =
    `${plural(tabs.length, "tab")} on ${plural(windows, "window")}` +
    (groups ? `, ${plural(groups, "group")}` : "");
  $duplicates.hidden = !duplicates;
  $duplicates.textContent = plural(duplicates, "duplicate");
  const closable =
    planCleanup(tabs, data.urlCounts, closePinned(), data.viewTabId).size > 0;
  $duplicates.ariaDisabled = String(!closable);
  $duplicates.title = closable
    ? "Close duplicate tabs"
    : "Pinned tabs are kept open, see Customize";

  if (!buckets.length) {
    state.layout = null;
    showCards([renderEmpty()]);
    return;
  }

  const columns = assignColumns(buckets, {
    count,
    expanded,
    previous: previous?.columns,
  });
  state.layout = { groupBy, ungroupedBy, columns, ranks: rankTabs(buckets) };

  const bucketsById = new Map(buckets.map((bucket) => [bucket.id, bucket]));
  showCards(
    renderColumns(
      columns.map((column) =>
        column.flatMap((id) => bucketsById.get(id) ?? []),
      ),
      {
        label: state.label,
        markActive: PER_WINDOW_GROUPINGS.has(groupBy),
        // The card already says so.
        markUnloaded: state.markUnloaded && groupBy !== "loaded",
        // The card already names the group.
        tabGroups: groupBy === "tabGroup" ? null : data.tabGroups,
        expanded,
        urlCounts: data.urlCounts,
        closePinned: closePinned(),
        viewTabId: data.viewTabId,
        closableUrlCounts: countUrls(
          closableTabs(data.tabs, closePinned(), data.viewTabId),
        ),
        onOpen: orReload(focusTab),
        onClose: orReload(closeTabs),
        onCloseCopies: closeCopies,
        onToggleMute: toggleMute,
        onToggle: toggleExpanded,
        cardWindow:
          groupBy === "window"
            ? (bucket) => {
                const windowId = Number(bucket.key);
                return mergeTargets(windowId).length ? windowId : undefined;
              }
            : null,
        // A window merge also moves the tabs the search hides.
        mergeable: !state.query,
        mergeMenu: $mergeMenu,
        onMergeMenu: openMergeMenu,
      },
    ),
  );
  if (mergeMenuSourceId !== null) {
    mergeButtonOf(mergeMenuSourceId)?.setAttribute("aria-expanded", "true");
  }
}

function renderFresh() {
  render({ fresh: true });
}

$groupBy.value = state.groupBy;
$ungroupedBy.value = state.ungroupedBy;
$sortBy.value = state.sortBy;
$label.value = state.label;
$pinnedTabs.value = state.pinnedTabs;
$markUnloaded.checked = state.markUnloaded;

/** @param {string} value */
function setSearch(value) {
  $search.value = value;
  searchChanged();
}
function searchChanged() {
  state.query = $search.value.trim();
  $searchClear.hidden = !$search.value;
  renderFresh();
  announceResults();
}

let statusTimer = 0;
/** Unlike #count, announced only when the user changes the search. */
function announceResults() {
  clearTimeout(statusTimer);
  $searchStatus.textContent = "";
  statusTimer = setTimeout(() => announce($tabCount.textContent), STATUS_DELAY);
}

/** @param {string} text Announced, then cleared. */
function announce(text) {
  clearTimeout(statusTimer);
  $searchStatus.textContent = text;
  statusTimer = setTimeout(() => {
    $searchStatus.textContent = "";
  }, STATUS_DURATION);
}
$search.addEventListener("input", searchChanged);
$searchClear.addEventListener("click", () => {
  setSearch("");
  $search.focus();
});
$duplicates.addEventListener("click", () => {
  if ($duplicates.ariaDisabled !== "true") {
    openCleanUp([
      ...planCleanup(
        shownTabs(),
        state.data.urlCounts,
        closePinned(),
        state.data.viewTabId,
      ).keys(),
    ]);
  }
});
for (const [$select, key] of /** @type {const} */ ([
  [$groupBy, "groupBy"],
  [$ungroupedBy, "ungroupedBy"],
  [$sortBy, "sortBy"],
  [$label, "label"],
  [$pinnedTabs, "pinnedTabs"],
])) {
  $select.addEventListener("change", () => {
    state[key] = $select.value;
    localStorage.setItem(key, $select.value);
    if (key === "groupBy") {
      groupByUnchosen = false;
    }
    renderFresh();
  });
}

$markUnloaded.addEventListener("change", () => {
  state.markUnloaded = $markUnloaded.checked;
  localStorage.setItem("markUnloaded", String(state.markUnloaded));
  renderFresh();
});

const $customizeClose = byId("customize-close", HTMLButtonElement);

/** @param {boolean} open */
function setCustomizeOpen(open) {
  $customizePanel.classList.toggle("open", open);
  $customizePanel.inert = !open;
  $customize.setAttribute("aria-expanded", String(open));
}
$customize.addEventListener("click", () => {
  const open = $customize.getAttribute("aria-expanded") !== "true";
  setCustomizeOpen(open);
  if (open) {
    $customizeClose.focus();
  }
});
$customizeClose.addEventListener("click", () => {
  setCustomizeOpen(false);
  $customize.focus();
});
document.addEventListener("click", (event) => {
  const target = /** @type {Node} */ (event.target);
  if (!$customizePanel.contains(target) && !$customize.contains(target)) {
    setCustomizeOpen(false);
  }
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    $customize.getAttribute("aria-expanded") === "true"
  ) {
    setCustomizeOpen(false);
    $customize.focus();
  }
});

/**
 * Aligns the menu below the button, focuses its first item when opened, and
 * moves focus between items with the arrow keys.
 *
 * @param {HTMLElement} $menu
 * @param {() => HTMLButtonElement | null} button The button, which re-rendering may replace.
 */
function setUpMenu($menu, button) {
  // Firefox lacks CSS anchor positioning before 147, so align the menu manually.
  // Unlike `toggle`, `beforetoggle` is synchronous, so the button is the right one.
  $menu.addEventListener("beforetoggle", (event) => {
    const open = /** @type {ToggleEvent} */ (event).newState === "open";
    const $button = button();
    $button?.setAttribute("aria-expanded", String(open));
    if (open && $button) {
      const rect = $button.getBoundingClientRect();
      $menu.style.top = `${rect.bottom + 4}px`;
      $menu.style.right = `${document.documentElement.clientWidth - rect.right}px`;
    }
  });
  const items = () =>
    [...$menu.querySelectorAll("button")].filter(($item) => !$item.hidden);
  $menu.addEventListener("toggle", (event) => {
    if (/** @type {ToggleEvent} */ (event).newState === "open") {
      items()[0]?.focus();
    }
  });
  $menu.addEventListener("keydown", (event) => {
    if (event.key === "Tab" || event.key === "Escape") {
      // Tab continues from the button, even if a click opened the menu.
      event.preventDefault();
      button()?.focus();
      $menu.hidePopover();
      return;
    }
    const $items = items();
    const index = $items.findIndex(($item) => $item === document.activeElement);
    const next = {
      ArrowDown: (index + 1) % $items.length,
      ArrowUp: (index - 1 + $items.length) % $items.length,
      Home: 0,
      End: $items.length - 1,
    }[event.key];
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    $items[next].focus();
  });
}
setUpMenu($reorganiseMenu, () => $reorganise);
setUpMenu($audioMenu, () => $audio);
$audioMuteAll.addEventListener("click", () => {
  const playing = state.data.tabs.filter((tab) => tab.audible && !tab.muted);
  setMuted(playing, true).catch(reportError);
});
$audioShowList.addEventListener("click", () => {
  $audioMenu.hidePopover();
  setSearch(addKeyword($search.value, AUDIO_KEYWORD));
});

/** @param {number} windowId */
function mergeButtonOf(windowId) {
  return /** @type {HTMLButtonElement | null} */ (
    $cards.querySelector(`button[data-focus-key="merge-into:${windowId}"]`)
  );
}

/**
 * Runs before the button toggles the menu, which it targets.
 *
 * @param {number} sourceId
 * @param {MouseEvent} event
 */
function openMergeMenu(sourceId, event) {
  if (mergeMenuSourceId === sourceId) {
    return;
  }
  if (mergeMenuSourceId !== null) {
    // Open for another window, so the toggle would close it.
    event.preventDefault();
    $mergeMenu.hidePopover();
    fillMergeMenu(sourceId);
    $mergeMenu.showPopover();
    return;
  }
  fillMergeMenu(sourceId);
}

/** @param {number} sourceId */
function fillMergeMenu(sourceId) {
  mergeMenuSourceId = sourceId;
  $mergeMenuTitle.textContent = `Merge ${windowName(sourceId)} into`;
  $mergeMenuItems.replaceChildren(
    ...mergeTargets(sourceId).map((target) => {
      const label = windowLabel(target.id, target.incognito, state.data);
      const $item = el("button", {
        type: "button",
        textContent: label,
      });
      $item.setAttribute("role", "menuitem");
      $item.addEventListener("click", () => {
        mergeButtonOf(sourceId)?.focus();
        $mergeMenu.hidePopover();
        mergeWindowInto(sourceId, target.id).catch(reportError);
      });
      return $item;
    }),
  );
}
setUpMenu($mergeMenu, () =>
  mergeMenuSourceId === null ? null : mergeButtonOf(mergeMenuSourceId),
);
$mergeMenu.addEventListener("beforetoggle", (event) => {
  if (/** @type {ToggleEvent} */ (event).newState === "closed") {
    mergeMenuSourceId = null;
  }
});
for (const [$item, asGroups] of /** @type {const} */ ([
  [$merge, false],
  [$mergeGroups, true],
])) {
  $item.addEventListener("click", () => {
    $reorganiseMenu.hidePopover();
    mergeWindows(asGroups).catch(reportError);
  });
}
$mirror.addEventListener("click", () => {
  $reorganiseMenu.hidePopover();
  mirrorGrouping().catch(reportError);
});
$undoMerge.addEventListener("click", () => {
  undoLastMerge().catch(reportError);
});
$cleanUpConfirm.addEventListener("click", closeCleanUpStep);
$cleanUpSkip.addEventListener("click", skipCleanUpStep);
$cleanUpCancel.addEventListener("click", () => $cleanUpDialog.close());
$cleanUpShowList.addEventListener("click", () => {
  $cleanUpDialog.close();
  setSearch(addKeyword($search.value, DUPLICATE_KEYWORD));
});
$cleanUpDialog.addEventListener("close", () => {
  highlightCleanUpStep();
  const { closed } = cleanUp;
  if (closed) {
    cleanUp.queue.then(() =>
      announce(`Closed ${plural(closed, "duplicate tab")}`),
    );
  }
});
$cleanUpList.addEventListener("keydown", (event) => {
  const radios = /** @type {HTMLElement[]} */ ([
    ...$cleanUpList.querySelectorAll(
      '[role="radio"]:not([aria-disabled="true"])',
    ),
  ]);
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[
    event.key
  ];
  const index = radios.findIndex((radio) => radio === document.activeElement);
  if (step && index !== -1) {
    event.preventDefault();
    const next = radios[(index + step + radios.length) % radios.length];
    next.focus();
    next.click();
  }
});
$undoCleanUp.addEventListener("click", () => {
  undoCleanUp().catch(reportError);
});

/**
 * The window card under a drag event, if the dragged window or tab can move
 * into it.
 *
 * @param {DragEvent} event
 */
function dropTarget(event) {
  if (
    drag === null ||
    !event.dataTransfer?.types.includes(
      drag.tabId === undefined ? WINDOW_DRAG_TYPE : TAB_DRAG_TYPE,
    ) ||
    !(event.target instanceof Element)
  ) {
    return null;
  }
  const $card = event.target.closest(".card[data-window-id]");
  if (!($card instanceof HTMLElement)) {
    return null;
  }
  const targetId = Number($card.dataset.windowId);
  return canMergeWindows(state.data.layout, drag.windowId, targetId)
    ? { $card, targetId }
    : null;
}

/**
 * @param {number} tabId
 * @param {number} targetId
 */
async function moveTabInto(tabId, targetId) {
  const plan = await prepareTabMove(tabId, targetId);
  if (!plan.steps.length) {
    // E.g. the tab closed meanwhile.
    scheduleLoad();
    return;
  }
  sessionStorage.setItem(UNDO_KEY, JSON.stringify(plan.snapshot));
  updateMergeButtons();
  await runMerge(plan);
}

/** @param {Element | null} $card */
function markDropTarget($card) {
  for (const $other of $cards.querySelectorAll(".drop-target")) {
    if ($other !== $card) {
      $other.classList.remove("drop-target");
    }
  }
  $card?.classList.add("drop-target");
}

function endDrag() {
  if (drag === null) {
    return;
  }
  drag = null;
  markDropTarget(null);
  $cards.querySelector(".dragging")?.classList.remove("dragging");
  if (renderPending && !merging) {
    renderPending = false;
    render();
  }
}

$cards.addEventListener("dragstart", (event) => {
  // Other drags, e.g. of a favicon, keep their default.
  const $handle =
    event.target instanceof Element
      ? event.target.closest(
          ".card-header[draggable='true'], button.tab[draggable='true']",
        )
      : null;
  const $card = $handle?.closest(".card[data-window-id]");
  if (
    !($handle instanceof HTMLElement) ||
    !($card instanceof HTMLElement) ||
    !event.dataTransfer
  ) {
    return;
  }
  $mergeMenu.hidePopover();
  const windowId = Number($card.dataset.windowId);
  if ($handle.dataset.tabId === undefined) {
    drag = { windowId };
    event.dataTransfer.setData(WINDOW_DRAG_TYPE, String(windowId));
    $card.classList.add("dragging");
  } else {
    drag = { windowId, tabId: Number($handle.dataset.tabId) };
    event.dataTransfer.setData(TAB_DRAG_TYPE, String(drag.tabId));
    $handle.closest("li")?.classList.add("dragging");
  }
  event.dataTransfer.effectAllowed = "move";
});
$cards.addEventListener("dragover", (event) => {
  const target = dropTarget(event);
  markDropTarget(target?.$card ?? null);
  if (target && event.dataTransfer) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }
});
$cards.addEventListener("dragleave", (event) => {
  if (!$cards.contains(/** @type {Node | null} */ (event.relatedTarget))) {
    markDropTarget(null);
  }
});
$cards.addEventListener("drop", (event) => {
  const target = dropTarget(event);
  const source = drag;
  if (!target || source === null) {
    return;
  }
  event.preventDefault();
  endDrag();
  (source.tabId === undefined
    ? mergeWindowInto(source.windowId, target.targetId)
    : moveTabInto(source.tabId, target.targetId)
  ).catch(reportError);
});
$cards.addEventListener("dragend", endDrag);

onTabDataChanged(scheduleLoad);

// Time buckets go stale without tab events, so refresh when returning.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    // In case a drag ended without `dragend`, so rendering resumes.
    endDrag();
  } else {
    scheduleLoad();
  }
});
window.addEventListener("focus", scheduleLoad);
window.addEventListener("resize", renderFresh);
$cards.addEventListener("mouseleave", () => {
  if (!cardsFocused()) {
    renderFresh();
  }
});
$cards.addEventListener("focusout", () => {
  // Deferred, as re-rendering briefly drops focus before restoring it.
  setTimeout(() => {
    // Not while away, e.g. after activating a tab, to keep rows on return.
    if (document.hasFocus() && !$cards.matches(":hover") && !cardsFocused()) {
      renderFresh();
    }
  });
});

load();
