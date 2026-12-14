/** AMO listing assets, shared by `scripts/screenshots.js` and `scripts/amo-listing.js`. */

export const ICON = "listing/icon-128.png";

/**
 * View settings per screenshot, in listing order. `drag` shows one window's
 * card (by "Window N") being dragged onto another's, `customize` opens the
 * Customize panel, `cleanUp` opens the duplicates dialog, and `audio` opens
 * the panel of tabs playing audio.
 *
 * @type {{file: string, caption: string, settings: Record<string, string>, drag?: {from: number, to: number}, customize?: true, cleanUp?: true, audio?: true}[]}
 */
export const SCREENSHOTS = [
  {
    file: "listing/screenshots/1-window.png",
    caption: "All open tabs, grouped by window.",
    settings: { groupBy: "window", sortBy: "order", label: "title" },
  },
  {
    file: "listing/screenshots/2-domain.png",
    caption: "Grouped by domain, with duplicate tabs marked.",
    settings: { groupBy: "domain", sortBy: "title", label: "both" },
  },
  {
    file: "listing/screenshots/3-tab-group.png",
    caption:
      "Grouped by tab group, with the other tabs grouped by domain and window.",
    settings: {
      groupBy: "tabGroup",
      ungroupedBy: "domainWindow",
      sortBy: "order",
      label: "title",
    },
  },
  {
    file: "listing/screenshots/4-created.png",
    caption: "Grouped by when tabs were opened.",
    settings: { groupBy: "created", sortBy: "recent", label: "both" },
  },
  {
    file: "listing/screenshots/5-loaded.png",
    caption:
      "Grouped by whether Firefox has loaded the tabs, with Customize open.",
    settings: { groupBy: "loaded", sortBy: "order", label: "title" },
    customize: true,
  },
  {
    file: "listing/screenshots/6-merge-window.png",
    caption: "Drag a window onto another to merge them.",
    settings: { groupBy: "window", sortBy: "order", label: "title" },
    drag: { from: 2, to: 3 },
  },
  {
    file: "listing/screenshots/7-duplicates.png",
    caption: "Close duplicate tabs, keeping the suggested copy.",
    settings: { groupBy: "window", sortBy: "order", label: "both" },
    cleanUp: true,
  },
  {
    file: "listing/screenshots/8-audio.png",
    caption: "Find and mute tabs playing audio.",
    settings: { groupBy: "window", sortBy: "order", label: "title" },
    audio: true,
  },
];

export const DAY = 24 * 60 * 60 * 1000;

/** The view's clock in screenshots (a Friday, local noon), so day and week labels don't change with the capture date. */
export const DEMO_NOW = new Date(2026, 11, 11, 12).getTime();

/**
 * Demo windows. The first is the one showing Crosstab. `age` (days before
 * `DEMO_NOW`) sets the recorded creation time. Pinned tabs must not be in a
 * group. Unloaded tabs must not be the first of a window other than the
 * first, which is active. `audible` tabs are shown as playing audio, without
 * playing any.
 *
 * @type {{tabs: {url: string, age: number, pinned?: boolean, unloaded?: boolean, audible?: boolean, muted?: boolean}[], groups?: {title: string, color: string, tabs: number[]}[]}[]}
 */
export const DEMO_WINDOWS = [
  {
    tabs: [
      { url: "https://developer.mozilla.org/en-US/docs/Web/CSS", age: 0 },
      {
        url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript",
        age: 0,
      },
      {
        url: "https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs",
        age: 1,
      },
      {
        url: "https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions",
        age: 1,
        unloaded: true,
      },
      { url: "https://github.com/caugner/crosstab", age: 0, pinned: true },
      { url: "https://github.com/mozilla/web-ext", age: 2 },
    ],
    groups: [{ title: "MDN", color: "blue", tabs: [0, 1, 2, 3] }],
  },
  {
    tabs: [
      { url: "https://en.wikipedia.org/wiki/Firefox", age: 3 },
      { url: "https://en.wikipedia.org/wiki/Tab_(interface)", age: 3 },
      {
        url: "https://en.wikipedia.org/wiki/Web_browser",
        age: 12,
        unloaded: true,
      },
      { url: "https://en.wikipedia.org/wiki/Firefox", age: 0 },
      {
        url: "https://www.mozilla.org/en-US/firefox/",
        age: 40,
        unloaded: true,
      },
      { url: "https://blog.mozilla.org/", age: 5 },
      {
        url: "https://commons.wikimedia.org/wiki/File:Beethoven_Moonlight_1st_movement.ogg",
        age: 3,
        muted: true,
      },
    ],
    groups: [{ title: "Reading", color: "yellow", tabs: [0, 1, 2] }],
  },
  {
    tabs: [
      { url: "https://caniuse.com/", age: 2 },
      { url: "https://web.dev/", age: 8 },
      {
        url: "https://developer.mozilla.org/en-US/docs/Web/CSS",
        age: 9,
        unloaded: true,
      },
      {
        url: "https://addons.mozilla.org/en-US/firefox/",
        age: 0,
        pinned: true,
      },
      { url: "https://www.w3.org/", age: 25, unloaded: true },
      { url: "https://github.com/mdn/content", age: 4 },
      { url: "https://en.wikipedia.org/wiki/Mozilla", age: 12 },
    ],
    groups: [{ title: "Compat", color: "green", tabs: [0, 1] }],
  },
  {
    tabs: [
      { url: "https://www.typescriptlang.org/", age: 6 },
      { url: "https://eslint.org/", age: 6 },
      { url: "https://prettier.io/", age: 6 },
      { url: "https://nodejs.org/en", age: 15, unloaded: true },
      { url: "https://www.rust-lang.org/", age: 60, unloaded: true },
      { url: "https://github.com/caugner/crosstab", age: 1 },
      { url: "https://radio.garden/", age: 0, audible: true },
    ],
    groups: [{ title: "Tooling", color: "purple", tabs: [0, 1, 2] }],
  },
];
