/** Days before today that get their own bucket, reaching the same weekday last week. */
const DAY_BUCKETS = 7;
/** Calendar weeks before the current one that get their own bucket. */
const WEEK_BUCKETS = 4;
/** Calendar months before the current one that get their own bucket. */
const MONTH_BUCKETS = 6;

// Labels are English like the rest of the UI; only the week start follows the locale.
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});
const MONTH = new Intl.DateTimeFormat("en-US", { month: "long" });
const MONTH_YEAR = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
});

/**
 * First day of the week (0 = Sunday) for a locale, or Monday if unknown.
 *
 * @param {string | undefined} locale
 */
export function firstDayOfWeek(locale) {
  try {
    // Firefox 153+.
    const intlLocale =
      /** @type {Intl.Locale & { getWeekInfo?: () => { firstDay: number } }} */ (
        new Intl.Locale(locale ?? "")
      );
    const firstDay = intlLocale.getWeekInfo?.().firstDay;
    return firstDay ? firstDay % 7 : 1;
  } catch {
    return 1;
  }
}

const WEEK_START = firstDayOfWeek(globalThis.navigator?.language);

/**
 * Local midnight, computed on calendar days so DST shifts don't skew it.
 *
 * @param {number} timestamp
 * @param {number} [days] Days to add.
 */
function startOfDay(timestamp, days = 0) {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** @param {number} timestamp */
function localDate(timestamp) {
  const date = new Date(timestamp);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * @param {number} daysAgo
 * @param {number} day
 */
function dayLabel(daysAgo, day) {
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  const weekday = WEEKDAY.format(day);
  return daysAgo === DAY_BUCKETS ? `Last ${weekday}` : weekday;
}

/**
 * Buckets by local calendar day for the last week, then by calendar week,
 * then by month. Keys are absolute dates, so a bucket keeps its key (and its
 * view state) when the day changes.
 *
 * @param {number | undefined} timestamp
 * @param {number} [now]
 * @param {number} [firstDay] First day of the week (0 = Sunday).
 * @returns {BucketInfo}
 */
export function timeBucket(timestamp, now = Date.now(), firstDay = WEEK_START) {
  if (!timestamp) {
    return { key: "unknown", label: "Unknown", order: 1 };
  }
  const today = startOfDay(now);
  const day = startOfDay(Math.min(timestamp, now));
  if (day >= startOfDay(today, -DAY_BUCKETS)) {
    // Rounded, as days around DST changes are 23 or 25 hours long.
    const daysAgo = Math.round((today - day) / 86_400_000);
    return {
      key: `day:${localDate(day)}`,
      label: dayLabel(daysAgo, day),
      order: -day,
      hint: SHORT_DATE.format(day),
    };
  }
  const weekday = new Date(today).getDay();
  const weekStart = startOfDay(today, -((weekday - firstDay + 7) % 7));
  for (let weeks = 1; weeks <= WEEK_BUCKETS; weeks++) {
    const start = startOfDay(weekStart, -7 * weeks);
    if (day >= start) {
      // Last week only holds the days not covered by day buckets.
      const end =
        weeks === 1
          ? startOfDay(today, -DAY_BUCKETS - 1)
          : startOfDay(start, 6);
      let label = `${weeks} weeks ago`;
      if (weeks === 1) {
        label =
          start === end ? `Last ${WEEKDAY.format(start)}` : "Earlier last week";
      }
      return {
        key: `week:${localDate(start)}`,
        label,
        order: -start,
        hint: SHORT_DATE.formatRange(start, end),
      };
    }
  }
  const beforeWeeks = startOfDay(weekStart, -7 * WEEK_BUCKETS - 1);
  const current = new Date(today);
  const date = new Date(day);
  const start = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  const cutoff = new Date(
    current.getFullYear(),
    current.getMonth() - MONTH_BUCKETS,
    1,
  ).getTime();
  if (start >= cutoff) {
    const sameYear = date.getFullYear() === current.getFullYear();
    // Reached when the week buckets start after the 1st.
    const thisMonth = sameYear && date.getMonth() === current.getMonth();
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 0).getTime();
    return {
      key: `month:${localDate(start).slice(0, 7)}`,
      label: thisMonth
        ? "Earlier this month"
        : (sameYear ? MONTH : MONTH_YEAR).format(start),
      order: -start,
      // Only the days before the week buckets, if these hold the rest.
      ...(end > beforeWeeks && {
        hint: SHORT_DATE.formatRange(start, beforeWeeks),
      }),
    };
  }
  return { key: "older", label: "Older", order: 0 };
}
