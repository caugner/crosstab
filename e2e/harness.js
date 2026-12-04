// Drives the built extension (`npm run build`) in headless Firefox, with
// fixture tabs served from localhost, so tests need no network.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { Builder, By, until } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";

/** Fixed, so the view URL is known before installing. */
const UUID = "6f1b3c1e-6c2a-4a8e-9d3b-c0ffee00e2e0";

/** Fixture windows for merging; the view's window first, so it is Window 1. */
export const WINDOWS = [
  { tabs: ["a1", "a2"] },
  {
    tabs: ["b1", "b2", "b3"],
    groups: [{ title: "Reading", color: "blue", tabs: [0, 1] }],
  },
  {
    tabs: ["c1", "c2", "c3"],
    pinned: [0],
    groups: [{ title: "Compat", color: "green", tabs: [1, 2] }],
  },
  { tabs: ["d1", "d2"] },
];

/**
 * @typedef {object} WindowSpec
 * @property {string[]} tabs Page names, one fixture tab each.
 * @property {number[]} [pinned] Indexes of tabs to pin.
 * @property {{title: string, color: string, tabs: number[]}[]} [groups]
 */

/**
 * @typedef {object} WindowState
 * @property {number} id
 * @property {number[]} tabs Tab IDs in tab order.
 * @property {number} groups Number of tab groups.
 */

/**
 * @typedef {object} State
 * @property {{id: number, windowId: number, active: boolean}} view
 * @property {number} current The view's current window.
 * @property {WindowState[]} windows In window-list order.
 */

/** @param {{reducedMotion?: boolean}} [options] */
export async function launch({ reducedMotion = false } = {}) {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(req.url?.slice(1) ?? "");
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><title>${name}</title><h1>${name}</h1>`);
  });
  await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(undefined)),
  );
  const address = server.address();
  const origin = `http://127.0.0.1:${typeof address === "object" ? address?.port : ""}`;

  const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
  const addonId = manifest.browser_specific_settings.gecko.id;
  const driver = await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(
      new firefox.Options()
        .addArguments("-headless", "--width=1400", "--height=1000")
        .setPreference(
          "extensions.webextensions.uuids",
          JSON.stringify({ [addonId]: UUID }),
        )
        .setPreference("ui.prefersReducedMotion", reducedMotion ? 1 : 0),
    )
    // Chrome context is needed to open the extension page.
    .setFirefoxService(
      new firefox.ServiceBuilder().addArguments("--allow-system-access"),
    )
    .build();
  await driver.installAddon(
    `web-ext-artifacts/crosstab-${manifest.version}.zip`,
    true,
  );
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
  await driver.manage().setTimeouts({ script: 30_000 });

  return {
    driver,
    /**
     * Replaces all other windows and tabs with fixture tabs; the first window
     * spec goes into the view's window, after the view.
     *
     * @param {WindowSpec[]} specs
     */
    async setUp(specs) {
      // Once the view moved to another window, its old handle no longer finds dialogs.
      for (const handle of await driver.getAllWindowHandles()) {
        await driver.switchTo().window(handle);
        if ((await driver.getCurrentUrl()).startsWith("moz-extension:")) {
          break;
        }
      }
      await driver.executeAsyncScript(setUpWindows, specs, origin);
      await driver.navigate().refresh();
      await waitForCards(driver, specs.length);
    },
    async close() {
      await driver.quit().catch(() => {});
      server.close();
    },
  };
}

/**
 * Runs in the Crosstab page, which has access to the WebExtension APIs.
 *
 * @param {WindowSpec[]} specs
 * @param {string} origin
 * @param {(error?: string) => void} done
 */
function setUpWindows(specs, origin, done) {
  (async () => {
    const view = await browser.tabs.getCurrent();
    for (const win of await browser.windows.getAll()) {
      if (win.id !== view?.windowId && win.id !== undefined) {
        await browser.windows.remove(win.id);
      }
    }
    const others = (await browser.tabs.query({ windowId: view?.windowId }))
      .filter((tab) => tab.id !== view?.id)
      .map((tab) => /** @type {number} */ (tab.id));
    await browser.tabs.remove(others);
    if (view?.pinned) {
      await browser.tabs.update(/** @type {number} */ (view.id), {
        pinned: false,
      });
    }

    for (const [i, spec] of specs.entries()) {
      const urls = spec.tabs.map(
        (name) => `${origin}/${encodeURIComponent(name)}`,
      );
      let windowId;
      let tabIds;
      if (i === 0) {
        windowId = view?.windowId;
        const tabs = [];
        for (const url of urls) {
          tabs.push(
            await browser.tabs.create({ windowId, url, active: false }),
          );
        }
        tabIds = tabs.map((tab) => tab.id);
      } else {
        const win = await browser.windows.create({ url: urls });
        windowId = win.id;
        tabIds = (win.tabs ?? []).map((tab) => tab.id);
      }
      for (const group of spec.groups ?? []) {
        const groupId = await browser.tabs.group({
          tabIds: group.tabs.map((j) => /** @type {number} */ (tabIds[j])),
          createProperties: { windowId },
        });
        await browser.tabGroups.update(groupId, {
          title: group.title,
          color: /** @type {browser.tabGroups.Color} */ (group.color),
        });
      }
      for (const j of spec.pinned ?? []) {
        await browser.tabs.update(/** @type {number} */ (tabIds[j]), {
          pinned: true,
        });
      }
    }
    for (let waited = 0; waited < 10_000; waited += 200) {
      if (!(await browser.tabs.query({ status: "loading" })).length) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await browser.tabs.update(/** @type {number} */ (view?.id), {
      active: true,
    });
    await browser.windows.update(/** @type {number} */ (view?.windowId), {
      focused: true,
    });
  })().then(
    () => done(),
    (error) => done(String(error)),
  );
}

/**
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {number} count
 */
async function waitForCards(driver, count) {
  await driver.wait(
    async () =>
      (await driver.executeScript(
        "return document.querySelectorAll('#cards .card').length",
      )) === count,
    10_000,
  );
  // Reloads (e.g. on `focus`) re-render the cards shortly after, which makes
  // elements found meanwhile stale.
  await driver.executeAsyncScript(`
    const done = arguments[arguments.length - 1];
    let timer = setTimeout(finish, 500);
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(finish, 500);
    });
    observer.observe(document.getElementById("cards"), { childList: true, subtree: true });
    function finish() {
      observer.disconnect();
      done();
    }
  `);
}

/**
 * @param {import("selenium-webdriver").WebDriver} driver
 * @returns {Promise<State>}
 */
export async function readState(driver) {
  const state = await driver.executeAsyncScript(`
    const done = arguments[0];
    (async () => {
      const windows = await browser.windows.getAll({ populate: true, windowTypes: ["normal"] });
      const view = await browser.tabs.getCurrent();
      return {
        view: { id: view.id, windowId: view.windowId, active: view.active },
        current: (await browser.windows.getCurrent()).id,
        windows: windows.map((win) => ({
          id: win.id,
          tabs: win.tabs.map((tab) => tab.id),
          groups: new Set(win.tabs.map((tab) => tab.groupId).filter((id) => id !== -1)).size,
        })),
      };
    })().then(done, (error) => done({ error: String(error) }));
  `);
  if (state.error) {
    throw new Error(state.error);
  }
  return state;
}

/**
 * Polls until the windows hold the same tabs and as many groups as expected,
 * with the view active, as undo takes a few seconds.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {State} expected
 */
export async function waitForLayout(driver, expected) {
  /** @type {State | undefined} */
  let state;
  try {
    await driver.wait(async () => {
      state = await readState(driver);
      return (
        layoutKey(state) === layoutKey(expected) &&
        groupCount(state) === groupCount(expected) &&
        state.view.active
      );
    }, 20_000);
  } catch {
    // Fall through, so the assertion shows the difference.
  }
  return /** @type {State} */ (state);
}

/**
 * Which tabs share a window, regardless of window IDs and order.
 *
 * @param {State} state
 */
export function layoutKey(state) {
  return JSON.stringify(
    state.windows.map((win) => [...win.tabs].sort((a, b) => a - b)).sort(),
  );
}

/** @param {State} state */
function groupCount(state) {
  return state.windows.reduce((sum, win) => sum + win.groups, 0);
}

/**
 * Picks the target in the source's merge menu.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {number} sourceId
 * @param {number} targetNumber The target's "Window N".
 */
export async function pickTarget(driver, sourceId, targetNumber) {
  await driver
    .findElement(By.css(`.card[data-window-id="${sourceId}"] .merge-into`))
    .click();
  for (const item of await driver.findElements(By.css("#merge-menu button"))) {
    if ((await item.getText()).startsWith(`Window ${targetNumber}`)) {
      await item.click();
      return;
    }
  }
  throw new Error(`No Window ${targetNumber} in the merge menu`);
}

/**
 * Records the page's animations until a second after the cards drop to the
 * given count, e.g. during a merge.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {number} cardCount
 * @returns {Promise<Map<string, number>>} Duration per animated pseudo-element.
 */
export async function recordAnimations(driver, cardCount) {
  // Collected in the page every frame, as polling over WebDriver can take
  // longer than an animation on slow machines.
  await driver.executeScript(`
    const seen = (window.__animations = {});
    (function collect() {
      for (const animation of document.getAnimations()) {
        seen[animation.effect.pseudoElement] = animation.effect.getTiming().duration;
      }
      window.__collecting = requestAnimationFrame(collect);
    })();
  `);
  let doneAt = 0;
  const startedAt = Date.now();
  while (!doneAt || Date.now() - doneAt < 1000) {
    if (Date.now() - startedAt > 20_000) {
      throw new Error(`Never got ${cardCount} cards`);
    }
    const cards = await driver.executeScript(
      `return document.querySelectorAll("#cards .card").length`,
    );
    if (cards === cardCount && !doneAt) {
      doneAt = Date.now();
    }
  }
  const seen = await driver.executeScript(`
    cancelAnimationFrame(window.__collecting);
    return window.__animations;
  `);
  return new Map(Object.entries(seen));
}

/**
 * Clicks once nothing covers the element, e.g. a view transition's overlay.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {import("selenium-webdriver").Locator} locator
 */
export async function clickWhenUncovered(driver, locator) {
  await driver.wait(async () => {
    try {
      await driver.findElement(locator).click();
      return true;
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === "ElementClickInterceptedError"
      ) {
        return false;
      }
      throw error;
    }
  }, 5000);
}

/**
 * Waits for a `confirm()` dialog and answers it.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {boolean} accept
 */
export async function answerConfirm(driver, accept) {
  await driver.wait(until.alertIsPresent(), 5000);
  const alert = await driver.switchTo().alert();
  const text = await alert.getText();
  await (accept ? alert.accept() : alert.dismiss());
  return text;
}
