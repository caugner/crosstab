import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addKeyword,
  closableTabs,
  countDuplicates,
  filterTabs,
  cleanUpStep,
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
  const cases = [
    { name: "keeps pinned tabs", closePinned: false, expected: [tab] },
    { name: "allows pinned tabs", closePinned: true, expected: [tab, pinned] },
  ];
  for (const { name, closePinned, expected } of cases) {
    await t.test(name, () => {
      assert.deepEqual(closableTabs([tab, pinned], closePinned), expected);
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
