import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { By, until } from "selenium-webdriver";

import { launch } from "./harness.js";

/** @type {Awaited<ReturnType<typeof launch>>} */
let browser;

before(async () => {
  browser = await launch();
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
