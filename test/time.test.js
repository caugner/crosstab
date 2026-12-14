import assert from "node:assert/strict";
import { test } from "node:test";

import { firstDayOfWeek, timeBucket } from "../view/lib/time.js";

const MONDAY = 1;
const SUNDAY = 0;
const FRIDAY = new Date(2026, 11, 11, 12);
const MONDAY_NOW = new Date(2026, 11, 7, 12);
/** Separator of `Intl.DateTimeFormat#formatRange()` in en-US. */
const TO = " – ";

test("timeBucket", async (t) => {
  const cases = [
    {
      name: "missing timestamp",
      timestamp: undefined,
      expected: { key: "unknown", label: "Unknown" },
    },
    {
      name: "future timestamp",
      timestamp: new Date(2026, 11, 12, 9),
      expected: { key: "day:2026-12-11", label: "Today", hint: "Dec 11" },
    },
    {
      name: "start of today",
      timestamp: new Date(2026, 11, 11),
      expected: { key: "day:2026-12-11", label: "Today", hint: "Dec 11" },
    },
    {
      name: "end of yesterday",
      timestamp: new Date(2026, 11, 10, 23, 59, 59, 999),
      expected: { key: "day:2026-12-10", label: "Yesterday", hint: "Dec 10" },
    },
    {
      name: "Friday: Monday of this week",
      timestamp: new Date(2026, 11, 7, 9),
      expected: { key: "day:2026-12-07", label: "Monday", hint: "Dec 7" },
    },
    {
      name: "Friday: Saturday of last week",
      timestamp: new Date(2026, 11, 5, 9),
      expected: { key: "day:2026-12-05", label: "Saturday", hint: "Dec 5" },
    },
    {
      name: "Friday: Friday of last week",
      timestamp: new Date(2026, 11, 4),
      expected: { key: "day:2026-12-04", label: "Last Friday", hint: "Dec 4" },
    },
    {
      name: "Friday: rest of last week",
      timestamp: new Date(2026, 11, 3, 23),
      expected: {
        key: "week:2026-11-30",
        label: "Earlier last week",
        hint: `Nov 30${TO}Dec 3`,
      },
    },
    {
      name: "Friday: start of last week",
      timestamp: new Date(2026, 10, 30),
      expected: {
        key: "week:2026-11-30",
        label: "Earlier last week",
        hint: `Nov 30${TO}Dec 3`,
      },
    },
    {
      name: "Friday: week before last",
      timestamp: new Date(2026, 10, 29, 23),
      expected: {
        key: "week:2026-11-23",
        label: "2 weeks ago",
        hint: `Nov 23${TO}29`,
      },
    },
    {
      name: "Friday: four weeks before this week",
      timestamp: new Date(2026, 10, 9),
      expected: {
        key: "week:2026-11-09",
        label: "4 weeks ago",
        hint: `Nov 9${TO}15`,
      },
    },
    {
      name: "Friday: rest of last month",
      timestamp: new Date(2026, 10, 8, 23),
      expected: {
        key: "month:2026-11",
        label: "November",
        hint: `Nov 1${TO}8`,
      },
    },
    {
      name: "Friday: six months ago",
      timestamp: new Date(2026, 5, 1),
      expected: { key: "month:2026-06", label: "June" },
    },
    {
      name: "Friday: seven months ago",
      timestamp: new Date(2026, 4, 31, 23),
      expected: { key: "older", label: "Older" },
    },
    {
      name: "Monday: Friday of last week",
      now: MONDAY_NOW,
      timestamp: new Date(2026, 11, 4, 9),
      expected: { key: "day:2026-12-04", label: "Friday", hint: "Dec 4" },
    },
    {
      name: "Monday: Monday of last week",
      now: MONDAY_NOW,
      timestamp: new Date(2026, 10, 30, 9),
      expected: { key: "day:2026-11-30", label: "Last Monday", hint: "Nov 30" },
    },
    {
      name: "Monday: Sunday before last week",
      now: MONDAY_NOW,
      timestamp: new Date(2026, 10, 29, 9),
      expected: {
        key: "week:2026-11-23",
        label: "2 weeks ago",
        hint: `Nov 23${TO}29`,
      },
    },
    {
      name: "Friday, weeks starting Sunday: rest of last week",
      firstDay: SUNDAY,
      timestamp: new Date(2026, 10, 29),
      expected: {
        key: "week:2026-11-29",
        label: "Earlier last week",
        hint: `Nov 29${TO}Dec 3`,
      },
    },
    {
      name: "Friday, weeks starting Sunday: week before last",
      firstDay: SUNDAY,
      timestamp: new Date(2026, 10, 28, 23),
      expected: {
        key: "week:2026-11-22",
        label: "2 weeks ago",
        hint: `Nov 22${TO}28`,
      },
    },
    {
      name: "Tuesday in January: single remaining day of last year's week",
      now: new Date(2027, 0, 5, 12),
      timestamp: new Date(2026, 11, 28),
      expected: {
        key: "week:2026-12-28",
        label: "Last Monday",
        hint: "Dec 28",
      },
    },
    {
      name: "Monday at month end: rest of this month",
      now: new Date(2029, 11, 31, 12),
      timestamp: new Date(2029, 11, 2, 23),
      expected: {
        key: "month:2029-12",
        label: "Earlier this month",
        hint: `Dec 1${TO}2`,
      },
    },
    {
      name: "January: month of last year",
      now: new Date(2027, 0, 5, 12),
      timestamp: new Date(2026, 10, 15),
      expected: { key: "month:2026-11", label: "November 2026" },
    },
    // DST starts on 2026-03-29 in Europe and on 2026-03-08 in the US.
    {
      name: "start of yesterday across a DST change",
      now: new Date(2026, 2, 30, 12),
      timestamp: new Date(2026, 2, 29),
      expected: { key: "day:2026-03-29", label: "Yesterday", hint: "Mar 29" },
    },
    {
      name: "end of the day before yesterday across a DST change",
      now: new Date(2026, 2, 9, 0, 30),
      timestamp: new Date(2026, 2, 7, 23, 59),
      expected: { key: "day:2026-03-07", label: "Saturday", hint: "Mar 7" },
    },
  ];
  for (const {
    name,
    timestamp,
    now = FRIDAY,
    firstDay = MONDAY,
    expected,
  } of cases) {
    await t.test(name, () => {
      // eslint-disable-next-line no-unused-vars
      const { order, ...actual } = timeBucket(
        timestamp?.valueOf(),
        now.valueOf(),
        firstDay,
      );
      assert.deepEqual(actual, expected);
    });
  }

  await t.test("orders buckets from newest to unknown", () => {
    const timestamps = [
      new Date(2026, 11, 11),
      new Date(2026, 11, 10),
      new Date(2026, 11, 4),
      new Date(2026, 11, 1),
      new Date(2026, 10, 20),
      new Date(2026, 10, 1),
      new Date(2026, 6, 1),
      new Date(2025, 0, 1),
      undefined,
    ];
    const orders = timestamps.map(
      (timestamp) =>
        timeBucket(timestamp?.valueOf(), FRIDAY.valueOf(), MONDAY).order ?? 0,
    );
    assert.deepEqual(
      orders,
      orders.toSorted((a, b) => a - b),
    );
    assert.equal(new Set(orders).size, orders.length);
  });
});

test("firstDayOfWeek", async (t) => {
  const cases = [
    { locale: "de-DE", expected: MONDAY },
    { locale: "en-US", expected: SUNDAY },
    { locale: undefined, expected: MONDAY },
    { locale: "not a locale", expected: MONDAY },
  ];
  for (const { locale, expected } of cases) {
    await t.test(String(locale), () => {
      assert.equal(firstDayOfWeek(locale), expected);
    });
  }
});
