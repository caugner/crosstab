// Captures the AMO listing screenshots in headless Firefox with demo tabs.
// Needs a build (`npm run build`) and network access for the demo pages.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Builder } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";

import {
  DAY,
  DEMO_NOW,
  DEMO_WINDOWS,
  SCREENSHOTS,
} from "../listing/listing.js";

const WIDTH = 1280;
const HEIGHT = 800;
/** Fixed, so the view URL is known before installing. */
const UUID = "6f1b3c1e-6c2a-4a8e-9d3b-c0ffee000001";

const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const addonId = manifest.browser_specific_settings.gecko.id;
const xpi = `web-ext-artifacts/crosstab-${manifest.version}.zip`;

const options = new firefox.Options()
  .addArguments("-headless")
  .setPreference(
    "extensions.webextensions.uuids",
    JSON.stringify({ [addonId]: UUID }),
  )
  .setPreference("layout.css.devPixelsPerPx", "1.0")
  .setPreference("ui.systemUsesDarkTheme", 0)
  // Sets the first day of the week.
  .setPreference("intl.accept_languages", "en-US");

const driver = await new Builder()
  .forBrowser("firefox")
  .setFirefoxOptions(options)
  // Chrome context is needed to open the extension page.
  .setFirefoxService(
    new firefox.ServiceBuilder().addArguments("--allow-system-access"),
  )
  .build();

try {
  await driver.installAddon(xpi, true);
  // Marionette refuses to navigate content to extension pages.
  await driver.setContext(firefox.Context.CHROME);
  await driver.executeScript(
    "openTrustedLinkIn(arguments[0], 'current')",
    `moz-extension://${UUID}/view/index.html`,
  );
  await driver.setContext(firefox.Context.CONTENT);
  await driver.wait(
    async () => (await driver.getCurrentUrl()).startsWith("moz-extension:"),
    10_000,
  );

  // Size the window so the viewport, not the outer window, is WIDTH x HEIGHT.
  await driver.manage().window().setRect({ width: WIDTH, height: HEIGHT });
  const [dw, dh] = await driver.executeScript(
    "return [outerWidth - innerWidth, outerHeight - innerHeight]",
  );
  await driver
    .manage()
    .window()
    .setRect({ width: WIDTH + dw, height: HEIGHT + dh });

  await driver.manage().setTimeouts({ script: 60_000 });
  await driver.executeAsyncScript(setupDemo, DEMO_WINDOWS, DAY, DEMO_NOW);
  await driver.setContext(firefox.Context.CHROME);
  await driver.executeScript(
    startAudio,
    DEMO_WINDOWS.flatMap((win) =>
      win.tabs.flatMap((tab) => (tab.audible ? [tab.url] : [])),
    ),
  );
  await driver.setContext(firefox.Context.CONTENT);
  // The view caches creation times, so reload after faking them.
  await driver.navigate().refresh();
  // Each screenshot's settings change re-renders with this clock.
  await driver.executeScript(setClock, DEMO_NOW);

  for (const {
    file,
    settings,
    drag,
    customize,
    cleanUp,
    audio,
  } of SCREENSHOTS) {
    await driver.executeScript(applySettings, settings);
    await driver.sleep(500);
    if (drag) {
      await driver.executeScript(showDrag, drag);
    }
    if (customize) {
      await toggleCustomize(driver);
    }
    if (cleanUp) {
      await driver.executeScript(
        "document.getElementById('duplicates').click()",
      );
      await driver.sleep(500);
    }
    if (audio) {
      await driver.executeScript("document.getElementById('audio').click()");
      await driver.sleep(500);
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await driver.takeScreenshot(), "base64");
    console.log(`Saved ${file}`);
    if (drag) {
      await driver.executeScript(endDrag);
    }
    if (customize) {
      await toggleCustomize(driver);
    }
    if (cleanUp) {
      await driver.executeScript(
        "document.getElementById('clean-up-dialog').close()",
      );
    }
    if (audio) {
      await driver.executeScript(
        "document.getElementById('audio-menu').hidePopover()",
      );
    }
  }
} finally {
  await driver.quit();
}

/**
 * Runs in the Crosstab page, which has access to the WebExtension APIs.
 *
 * @param {typeof DEMO_WINDOWS} windows
 * @param {number} day
 * @param {number} now Reference time for the tabs' ages.
 * @param {() => void} done
 */
async function setupDemo(windows, day, now, done) {
  const sleep = (/** @type {number} */ ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  const current = await browser.windows.getCurrent();
  /** @type {{windowId: number, tabIds: number[]}[]} */
  const created = [];
  for (const [i, win] of windows.entries()) {
    const urls = win.tabs.map((tab) => tab.url);
    if (i === 0) {
      const tabs = await Promise.all(
        urls.map((url) =>
          browser.tabs.create({ windowId: current.id, url, active: false }),
        ),
      );
      created.push({
        windowId: current.id ?? -1,
        tabIds: tabs.map((tab) => tab.id ?? -1),
      });
    } else {
      const { id, tabs = [] } = await browser.windows.create({ url: urls });
      created.push({
        windowId: id ?? -1,
        tabIds: tabs.map((tab) => tab.id ?? -1),
      });
    }
  }

  for (let waited = 0; waited < 30_000; waited += 500) {
    const loading = await browser.tabs.query({ status: "loading" });
    if (!loading.length) {
      break;
    }
    await sleep(500);
  }
  // Let the background record its own creation times first.
  await sleep(1000);

  for (const [i, win] of windows.entries()) {
    const { windowId, tabIds } = created[i];
    await Promise.all(
      win.tabs.map((tab, j) =>
        browser.sessions.setTabValue(
          tabIds[j],
          "createdAt",
          now - tab.age * day - j * 60_000,
        ),
      ),
    );
    for (const group of win.groups ?? []) {
      const groupId = await browser.tabs.group({
        tabIds: group.tabs.map((j) => tabIds[j]),
        createProperties: { windowId },
      });
      await browser.tabGroups.update(groupId, {
        title: group.title,
        color: /** @type {browser.tabGroups.Color} */ (group.color),
      });
    }
    for (const [j, tab] of win.tabs.entries()) {
      if (tab.pinned || tab.muted) {
        await browser.tabs.update(tabIds[j], {
          pinned: tab.pinned,
          muted: tab.muted,
        });
      }
    }
  }
  const unloaded = windows.flatMap((win, i) =>
    win.tabs.flatMap((tab, j) => (tab.unloaded ? [created[i].tabIds[j]] : [])),
  );
  // Access the tabs in tab strip order, so sorting by recency is stable and
  // keeps each tab group together.
  const [self] = await browser.tabs.query({
    active: true,
    windowId: current.id,
  });
  // Focusing a window also accesses its active tab, so visit one at a time.
  for (const { windowId } of created.toReversed()) {
    await browser.windows.update(windowId, { focused: true });
    for (const { id } of await browser.tabs.query({ windowId })) {
      if (id !== undefined && id !== self.id && !unloaded.includes(id)) {
        await browser.tabs.update(id, { active: true });
        await sleep(50);
      }
    }
  }
  await browser.tabs.update(self.id ?? -1, { active: true });
  await browser.tabs.discard(unloaded);
  done();
}

/**
 * Runs in the Crosstab page: shifts `Date.now()` to start at `now`. It keeps
 * ticking, as the view uses it for timers too.
 *
 * @param {number} now
 */
function setClock(now) {
  // The page's `Date`, not the one of the sandbox running this script.
  const { Date } = window;
  const realNow = Date.now;
  const offset = now - realNow();
  Date.now = () => realNow() + offset;
}

/**
 * Runs in the browser chrome: marks the tabs with these URLs as playing audio,
 * as headless Firefox has no audio output.
 *
 * @param {string[]} urls
 */
function startAudio(urls) {
  // @ts-expect-error Chrome-only global.
  // eslint-disable-next-line no-undef
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    for (const tab of win.gBrowser.tabs) {
      if (urls.includes(tab.linkedBrowser.currentURI.spec)) {
        tab.toggleAttribute("soundplaying", true);
        win.gBrowser._tabAttrModified(tab, ["soundplaying"]);
      }
    }
  }
}

/** Opens or closes the Customize panel, and waits for it to slide. */
async function toggleCustomize(
  /** @type {import("selenium-webdriver").WebDriver} */ driver,
) {
  await driver.executeScript("document.getElementById('customize').click()");
  await driver.sleep(800);
}

/**
 * Runs in the Crosstab page.
 *
 * @param {Record<string, string>} settings
 */
function applySettings({ groupBy, ungroupedBy = "none", sortBy, label }) {
  for (const [id, value] of Object.entries({
    "group-by": groupBy,
    "ungrouped-by": ungroupedBy,
    "sort-by": sortBy,
    label,
  })) {
    const select = /** @type {HTMLSelectElement} */ (
      document.getElementById(id)
    );
    select.value = value;
    select.dispatchEvent(new Event("change"));
  }
  /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
}

/**
 * Runs in the Crosstab page: starts dragging a window card over another, with
 * a drag image and pointer, which screenshots of synthetic drags lack.
 *
 * @param {{from: number, to: number}} drag Window numbers, as in "Window N".
 */
function showDrag({ from, to }) {
  // Defined here, as only this function's source is sent to the page.
  const windowCard = (/** @type {number} */ n) => {
    const card = [...document.querySelectorAll(".card[data-window-id]")].find(
      (card) =>
        card.querySelector(".name")?.textContent?.startsWith(`Window ${n}`),
    );
    if (!(card instanceof HTMLElement)) {
      throw new Error(`No card for Window ${n}`);
    }
    return card;
  };
  const header = /** @type {HTMLElement} */ (
    windowCard(from).querySelector(".card-header")
  );
  const row = /** @type {HTMLElement} */ (windowCard(to).querySelector("li"));
  const dataTransfer = new DataTransfer();
  const fire = (/** @type {Element} */ node, /** @type {string} */ type) =>
    node.dispatchEvent(
      new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
    );
  fire(header, "dragstart");
  fire(row, "dragover");

  // Where the pointer is, and where it grabbed the header.
  const target = row.getBoundingClientRect();
  const x = target.left + 150;
  const y = target.top + target.height * 0.6;
  // Right of the title, so the pointer doesn't cover it.
  const grab = { x: 130, y: header.offsetHeight / 2 };

  // A card of its own, so the header keeps its card styles; see view.css.
  const image = document.createElement("div");
  image.className = "card screenshot-drag-image";
  image.append(header.cloneNode(true));
  Object.assign(image.style, {
    left: `${x - grab.x}px`,
    top: `${y - grab.y}px`,
    width: `${header.offsetWidth}px`,
  });
  const pointer = document.createElement("div");
  pointer.className = "screenshot-pointer";
  Object.assign(pointer.style, { left: `${x}px`, top: `${y}px` });
  const overlay = document.createElement("div");
  overlay.id = "screenshot-drag";
  overlay.append(image, pointer);
  document.body.append(overlay);
}

/** Runs in the Crosstab page: undoes `showDrag()`. */
function endDrag() {
  document.getElementById("screenshot-drag")?.remove();
  document
    .querySelector(".card.dragging .card-header")
    ?.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
}
