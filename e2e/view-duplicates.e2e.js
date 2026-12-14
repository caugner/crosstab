import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { By, until } from "selenium-webdriver";

import { answerConfirm, clickWhenUncovered, launch } from "./harness.js";

/** @type {Awaited<ReturnType<typeof launch>>} */
let browser;

before(async () => {
  browser = await launch();
  // Its window card holds both views, which a domain card would not.
  await browser.driver.executeScript(
    "localStorage.setItem('groupBy', 'window')",
  );
  await browser.setUp([{ tabs: ["other"] }]);
});
after(() => browser?.close());

/**
 * Runs `script` in the view, with `browser` and `view` (its tab) in scope.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {string} script An async function body.
 */
async function inView(driver, script) {
  return driver.executeAsyncScript(`
    const done = arguments[0];
    browser.tabs.getCurrent().then(async (view) => { ${script} }).then(done);
  `);
}

/**
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {boolean} visible
 */
async function waitForDuplicatesButton(driver, visible) {
  await driver.wait(
    async () =>
      (await driver.executeScript(
        "return !document.getElementById('duplicates').hidden",
      )) === visible,
    10_000,
  );
}

test("never closes this view as a duplicate of another view", async () => {
  const { driver } = browser;
  const otherId = await inView(
    driver,
    `const other = await browser.tabs.create({
      url: location.href,
      pinned: true,
      active: false,
    });
    return other.id;`,
  );
  await driver.wait(
    until.elementLocated(By.css(`[data-tab-id="${otherId}"]`)),
    10_000,
  );
  // Neither this unpinned view nor the pinned one is closed.
  assert.equal(
    await driver.executeScript(
      "return document.getElementById('duplicates').hidden",
    ),
    true,
  );

  await inView(
    driver,
    `await browser.tabs.update(${otherId}, { pinned: false });`,
  );
  await waitForDuplicatesButton(driver, true);
  await driver.findElement(By.id("duplicates")).click();
  const dialog = driver.findElement(By.id("clean-up-dialog"));
  await driver.wait(until.elementIsVisible(dialog), 5000);
  assert.equal(
    await driver.findElement(By.id("clean-up-confirm")).getText(),
    "Close 1 tab",
  );
  await driver.findElement(By.id("clean-up-confirm")).click();

  await driver.wait(
    async () =>
      (
        await inView(
          driver,
          `return (await browser.tabs.query({ url: location.href })).map((tab) => tab.id === view.id);`,
        )
      ).join() === "true",
    10_000,
  );
});

test("never closes this view with its card", async () => {
  const { driver } = browser;
  const [viewId, otherId] = await inView(
    driver,
    `const other = await browser.tabs.create({ url: location.href, active: false });
    return [view.id, other.id];`,
  );
  // Rendered with the new view, not left over from the previous test.
  await driver.wait(
    until.elementLocated(By.css(`[data-tab-id="${otherId}"]`)),
    10_000,
  );
  const row = driver.findElement(By.css(`li:has(> [data-tab-id="${viewId}"])`));
  assert.equal((await row.findElements(By.css("button.close"))).length, 0);

  await clickWhenUncovered(
    driver,
    By.css(`.card:has([data-tab-id="${viewId}"]) .close-all`),
  );
  assert.match(await answerConfirm(driver, true), /^Close 2 other tabs in /);
  await driver.wait(
    async () =>
      (
        await inView(
          driver,
          `return (await browser.tabs.query({ windowId: view.windowId })).map((tab) => tab.id === view.id);`,
        )
      ).join() === "true",
    10_000,
  );
});
