import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addKeyword,
  closableTabs,
  countDuplicates,
  filterTabs,
  cleanUpStep,
  hiddenViews,
  planCleanup,
} from "../view/lib/filter.js";
import { countUrls } from "../view/lib/grouping.js";
import { makeTab } from "./helpers.js";

test("filterTabs", async (t) => {
  const mdn = makeTab({
    title: "MDN Web Docs",
    url: "https://developer.mozilla.org/",
  });
  const blog = makeTab({ title: "Blog", url: "https://example.com/MDN" });
  const other = makeTab({ title: "Other", url: "https://example.com/other" });
  const copy = makeTab({
    title: "Copy",
    url: "https://example.com/other#top",
    audible: true,
  });
  const muted = makeTab({
    title: "Muted",
    url: "https://example.org/",
    muted: true,
  });
  const tabs = [mdn, blog, other, copy, muted];
  const urlCounts = countUrls(tabs);
  const cases = [
    { name: "empty query", query: "", expected: tabs },
    {
      name: "query matches title or URL, ignoring case",
      query: "mdn",
      expected: [mdn, blog],
    },
    {
      name: "duplicates keyword, ignoring case",
      query: "IS:Duplicate",
      expected: [other, copy],
    },
    {
      name: "query matches a domain",
      query: "example.com",
      expected: [blog, other, copy],
    },
    {
      name: "query and duplicates",
      query: "copy is:duplicate",
      expected: [copy],
    },
    {
      name: "audio keyword includes muted tabs",
      query: "is:audio",
      expected: [copy, muted],
    },
    {
      name: "audio and duplicates",
      query: "is:audio is:duplicate",
      expected: [copy],
    },
    { name: "no match", query: "nope", expected: [] },
  ];
  for (const { name, query, expected } of cases) {
    await t.test(name, () => {
      assert.deepEqual(filterTabs(tabs, query, urlCounts), expected);
    });
  }
});

test("addKeyword", async (t) => {
  const cases = [
    { name: "empty query", query: "", expected: "is:audio" },
    { name: "prepends", query: " mdn ", expected: "is:audio mdn" },
    {
      name: "keeps a present keyword, ignoring case",
      query: "mdn IS:Audio",
      expected: "mdn IS:Audio",
    },
  ];
  for (const { name, query, expected } of cases) {
    await t.test(name, () => {
      assert.equal(addKeyword(query, "is:audio"), expected);
    });
  }
});

test("countDuplicates counts tabs sharing a URL up to the fragment", () => {
  const tabs = [
    makeTab({ url: "https://a.test/#x" }),
    makeTab({ url: "https://a.test/#y" }),
    makeTab({ url: "https://a.test/?q" }),
    makeTab({ url: "https://b.test/" }),
  ];
  const urlCounts = countUrls(tabs);
  assert.equal(urlCounts.get("https://a.test/"), 2);
  assert.equal(countDuplicates(tabs, urlCounts), 2);
  // Counts come from all tabs, so a filtered subset still reports duplicates.
  assert.equal(countDuplicates(tabs.slice(0, 1), urlCounts), 1);
});

test("planCleanup has one step per URL with a visible tab to close", () => {
  const a = [
    makeTab({ url: "https://a.test/#x" }),
    makeTab({ url: "https://a.test/#y" }),
    makeTab({ url: "https://a.test/" }),
  ];
  const b = [
    makeTab({ url: "https://b.test/" }),
    makeTab({ url: "https://b.test/" }),
  ];
  const pinned = [
    makeTab({ url: "https://c.test/", pinned: true }),
    makeTab({ url: "https://c.test/", pinned: true }),
  ];
  const all = [...a, ...b, ...pinned, makeTab({ url: "https://d.test/" })];
  const urlCounts = countUrls(all);
  const cases = [
    { name: "tabs per set do not matter", tabs: all, expected: 2 },
    {
      name: "a search showing one copy",
      tabs: [a[0], b[0], b[1]],
      expected: 1,
    },
  ];
  for (const { name, tabs, expected } of cases) {
    assert.equal(planCleanup(tabs, urlCounts, false).size, expected, name);
  }
  assert.equal(planCleanup(all, urlCounts, true).size, 3, "pinned closable");
});

test("countUrls counts private and normal tabs separately", () => {
  const url = "https://a.test/";
  const tabs = [
    makeTab({ url }),
    makeTab({ url, incognito: true }),
    makeTab({ url, incognito: true }),
  ];
  const urlCounts = countUrls(tabs);
  assert.equal(urlCounts.get(url), 1);
  assert.equal(countDuplicates(tabs, urlCounts), 2);
});

test("countUrls ignores internal about: pages", () => {
  const tabs = [
    makeTab({ url: "about:newtab" }),
    makeTab({ url: "about:newtab" }),
  ];
  const urlCounts = countUrls(tabs);
  assert.equal(urlCounts.size, 0);
  assert.equal(countDuplicates(tabs, urlCounts), 0);
});

test("closableTabs", async (t) => {
  const tab = makeTab();
  const pinned = makeTab({ pinned: true });
  const view = makeTab();
  const pinnedView = makeTab({ pinned: true });
  const cases = [
    { name: "keeps pinned tabs", closePinned: false, expected: [tab] },
    { name: "allows pinned tabs", closePinned: true, expected: [tab, pinned] },
    {
      name: "keeps this Crosstab view",
      closePinned: true,
      tabs: [tab, view],
      viewTabId: view.id,
      expected: [tab],
    },
    {
      name: "keeps this pinned Crosstab view if pinned tabs are allowed",
      closePinned: true,
      tabs: [pinned, pinnedView],
      viewTabId: pinnedView.id,
      expected: [pinned],
    },
  ];
  for (const { name, closePinned, tabs, viewTabId, expected } of cases) {
    await t.test(name, () => {
      assert.deepEqual(
        closableTabs(tabs ?? [tab, pinned], closePinned, viewTabId),
        expected,
      );
    });
  }
});

test("cleanUpStep keeps", async (t) => {
  const cases = [
    {
      name: "a pinned tab over a grouped one",
      keep: { pinned: true },
      other: { groupId: 7, active: true },
    },
    {
      name: "a grouped tab over an active one",
      keep: { groupId: 7, discarded: true },
      other: { active: true, lastAccessed: 9 },
    },
    {
      name: "the active tab over a loaded one",
      keep: { active: true, discarded: true },
      other: { lastAccessed: 9 },
    },
    {
      name: "a loaded tab over a recent one",
      keep: {},
      other: { discarded: true, lastAccessed: 9 },
    },
    {
      name: "the most recently used tab",
      keep: { lastAccessed: 9 },
      other: { lastAccessed: 1 },
    },
    { name: "the lower tab ID on a tie", keep: {}, other: {}, keepFirst: true },
  ];
  for (const { name, keep, other, keepFirst = false } of cases) {
    await t.test(name, () => {
      // Unless testing the tie-break, the other copy has the lower ID.
      const first = makeTab(keepFirst ? keep : other);
      const second = makeTab(keepFirst ? other : keep);
      const [b, a] = keepFirst ? [first, second] : [second, first];
      assert.deepEqual(cleanUpStep([a, b], true), {
        keep: b,
        kept: [],
        close: [a],
      });
    });
  }
});

test("cleanUpStep with pinned copies", async (t) => {
  const url = "https://example.com/dup";
  const first = makeTab({ url, pinned: true, lastAccessed: 2 });
  const second = makeTab({ url, pinned: true, lastAccessed: 1 });
  const tab = makeTab({ url });
  const copies = [tab, second, first];
  const cases = [
    {
      name: "keeps pinned copies open",
      closePinned: false,
      expected: { keep: first, kept: [second], close: [tab] },
    },
    {
      name: "closes pinned copies if allowed",
      closePinned: true,
      expected: { keep: first, kept: [], close: [second, tab] },
    },
    {
      name: "keeps the picked copy and pinned copies open",
      closePinned: false,
      keepId: tab.id,
      expected: { keep: tab, kept: [first, second], close: [] },
      nothingToClose: true,
    },
    {
      name: "keeps the picked copy",
      closePinned: true,
      keepId: tab.id,
      expected: { keep: tab, kept: [], close: [first, second] },
    },
    {
      name: "has nothing to close if all are pinned and kept open",
      closePinned: false,
      copies: [first, second],
      nothingToClose: true,
    },
  ];
  for (const c of cases) {
    await t.test(c.name, () => {
      const step = cleanUpStep(c.copies ?? copies, c.closePinned, c.keepId);
      assert.deepEqual(step, c.nothingToClose ? null : c.expected);
    });
  }
});

test("cleanUpStep keeps this Crosstab view", async (t) => {
  const url = "https://example.com/view";
  const view = makeTab({ url, discarded: true });
  const pinnedView = makeTab({ url, pinned: true, discarded: true });
  const recent = makeTab({ url, groupId: 7, active: true, lastAccessed: 9 });
  const pinned = makeTab({ url, pinned: true, lastAccessed: 9 });
  const cases = [
    {
      name: "over a grouped, active, recent copy",
      copies: [view, recent],
      closePinned: false,
      expected: { keep: view, kept: [], close: [recent] },
    },
    {
      name: "over a picked copy",
      copies: [view, recent],
      closePinned: false,
      keepId: recent.id,
      expected: { keep: view, kept: [], close: [recent] },
    },
    {
      name: "pinned, over an unpinned copy",
      copies: [pinnedView, recent],
      closePinned: false,
      expected: { keep: pinnedView, kept: [], close: [recent] },
    },
    {
      name: "pinned, keeping other pinned copies open",
      copies: [pinnedView, pinned, recent],
      closePinned: false,
      expected: { keep: pinnedView, kept: [pinned], close: [recent] },
    },
    {
      name: "pinned, closing other pinned copies if allowed",
      copies: [pinnedView, pinned],
      closePinned: true,
      expected: { keep: pinnedView, kept: [], close: [pinned] },
    },
    {
      name: "pinned, with only pinned copies kept open",
      copies: [pinnedView, pinned],
      closePinned: false,
      expected: null,
    },
  ];
  for (const { name, copies, closePinned, keepId, expected } of cases) {
    await t.test(name, () => {
      const viewTabId = copies[0].id;
      assert.deepEqual(
        cleanUpStep(copies, closePinned, keepId, viewTabId),
        expected,
      );
    });
  }
});

test("hiddenViews", async (t) => {
  const viewUrl = "moz-extension://abc/view/index.html";
  const view = (overrides = {}) => makeTab({ url: viewUrl, ...overrides });
  const cases = [
    {
      name: "a lone view",
      tabs: [view(), makeTab()],
      hidden: [0],
    },
    {
      name: "a lone pinned view",
      tabs: [view({ pinned: true })],
      hidden: [0],
    },
    { name: "two unpinned views", tabs: [view(), view()], hidden: [] },
    {
      name: "this pinned view and an unpinned one",
      tabs: [view({ pinned: true }), view()],
      hidden: [],
    },
    {
      name: "this pinned view and a pinned one",
      tabs: [view({ pinned: true }), view({ pinned: true })],
      hidden: [],
    },
    {
      name: "this unpinned view and a pinned one",
      tabs: [view(), view({ pinned: true })],
      hidden: [0],
    },
    {
      name: "this unpinned view and a pinned one with a fragment",
      tabs: [view(), makeTab({ url: `${viewUrl}#x`, pinned: true })],
      hidden: [0],
    },
    {
      name: "this unpinned view, a pinned one and an unpinned one",
      tabs: [view(), view({ pinned: true }), view()],
      hidden: [0],
    },
    {
      name: "a normal and a private view",
      tabs: [view(), view({ incognito: true })],
      hidden: [0, 1],
    },
    {
      name: "two normal views and a private one",
      tabs: [view(), view(), view({ incognito: true })],
      hidden: [2],
    },
    {
      name: "this unpinned view and a pinned one in the other mode",
      tabs: [view(), view(), view({ pinned: true, incognito: true })],
      hidden: [2],
    },
    {
      name: "unpinned and pinned views, but not this one",
      tabs: [view(), view({ pinned: true })],
      viewTabId: -1,
      hidden: [],
    },
  ];
  for (const { name, tabs, viewTabId = tabs[0].id, hidden } of cases) {
    await t.test(name, () => {
      const isHidden = hiddenViews(tabs, viewUrl, viewTabId);
      assert.deepEqual(
        tabs.filter(isHidden),
        hidden.map((i) => tabs[i]),
      );
    });
  }
});

test("planCleanup", () => {
  const url = "https://example.com/dup";
  const keep = makeTab({ url, lastAccessed: 2 });
  const copy = makeTab({ url: `${url}#x`, lastAccessed: 1 });
  const tabs = [copy, keep, makeTab(), makeTab({ url: "about:newtab" })];
  assert.deepEqual(
    planCleanup(tabs, countUrls(tabs), false),
    new Map([[url, { keep, kept: [], close: [copy] }]]),
  );
});

test("planCleanup keeps this Crosstab view", () => {
  const url = "https://example.com/view";
  const view = makeTab({ url });
  const other = makeTab({ url, active: true, lastAccessed: 9 });
  const tabs = [view, other];
  assert.deepEqual(
    planCleanup(tabs, countUrls(tabs), false, view.id),
    new Map([[url, { keep: view, kept: [], close: [other] }]]),
  );
});
