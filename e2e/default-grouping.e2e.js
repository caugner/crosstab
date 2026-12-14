import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { By } from "selenium-webdriver";

import { launch } from "./harness.js";

/** @type {Awaited<ReturnType<typeof launch>>} */
let browser;

before(async () => {
  browser = await launch();
});
after(() => browser?.close());

/** @param {import("selenium-webdriver").WebDriver} driver */
async function grouping(driver) {
  return driver.executeScript(`return {
    shown: document.getElementById("cards").dataset.groupBy,
    selected: document.getElementById("group-by").value,
    stored: localStorage.getItem("groupBy"),
  }`);
}

test("groups by domain until chosen while there is one window", async () => {
  const { driver } = browser;
  await browser.setUp([{ tabs: ["a1", "a2"] }]);
  assert.deepEqual(await grouping(driver), {
    shown: "domain",
    selected: "domain",
    stored: null,
  });

  // A new window keeps the grouping until the page reloads.
  await driver.executeAsyncScript(`
    const done = arguments[0];
    browser.windows.create({ url: "about:blank" }).then(() => done());
  `);
  await driver.wait(
    async () =>
      (await driver.findElement(By.id("tab-count")).getText()).includes(
        "2 windows",
      ),
    10_000,
  );
  assert.equal((await grouping(driver)).shown, "domain");

  await browser.setUp([{ tabs: ["a1"] }, { tabs: ["b1"] }]);
  assert.deepEqual(await grouping(driver), {
    shown: "window",
    selected: "window",
    stored: null,
  });
});

test("keeps a chosen grouping with one window", async () => {
  const { driver } = browser;
  await browser.setUp([{ tabs: ["a1"] }, { tabs: ["b1"] }]);
  const select = driver.findElement(By.id("group-by"));
  await select.findElement(By.css('option[value="domain"]')).click();
  await select.findElement(By.css('option[value="window"]')).click();

  await browser.setUp([{ tabs: ["a1", "a2"] }]);
  assert.deepEqual(await grouping(driver), {
    shown: "window",
    selected: "window",
    stored: "window",
  });
});
