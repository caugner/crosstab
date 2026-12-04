import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { By, until } from "selenium-webdriver";

import { launch } from "./harness.js";

/** @type {Awaited<ReturnType<typeof launch>>} */
let browser;

before(async () => {
  browser = await launch();
  await browser.setUp([
    { tabs: ["dup", "other"] },
    {
      tabs: ["dup", "dup"],
      groups: [{ title: "Kept", color: "blue", tabs: [1] }],
    },
  ]);
});
after(() => browser?.close());

/**
 * The tabs showing the "dup" page, and whether each is in a tab group.
 *
 * @param {import("selenium-webdriver").WebDriver} driver
 * @returns {Promise<boolean[]>}
 */
async function dupTabs(driver) {
  return driver.executeAsyncScript(`
    const done = arguments[0];
    browser.tabs
      .query({})
      .then((tabs) =>
        done(tabs.filter((tab) => tab.url?.endsWith("/dup")).map((tab) => tab.groupId !== -1)),
      );
  `);
}

/**
 * @param {import("selenium-webdriver").WebDriver} driver
 * @param {number} count
 */
async function waitForDupTabs(driver, count) {
  await driver.wait(
    async () => (await dupTabs(driver)).length === count,
    10_000,
  );
}

test("closes duplicates except the grouped copy, and undoes it", async () => {
  const { driver } = browser;
  await driver.findElement(By.id("duplicates")).click();
  const dialog = driver.findElement(By.id("clean-up-dialog"));
  await driver.wait(until.elementIsVisible(dialog), 5000);
  assert.equal(
    await driver.findElement(By.id("clean-up-confirm")).getText(),
    "Close 2 tabs",
  );

  await driver.findElement(By.id("clean-up-confirm")).click();
  await waitForDupTabs(driver, 1);
  assert.deepEqual(await dupTabs(driver), [true]);
  await driver.wait(until.elementIsNotVisible(dialog), 5000);

  const undo = driver.findElement(By.id("undo-clean-up"));
  await driver.wait(until.elementIsVisible(undo), 5000);
  assert.equal(await undo.getText(), "Undo closing 2 duplicates");
  await undo.click();
  await waitForDupTabs(driver, 3);
});
