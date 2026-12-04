import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { By } from "selenium-webdriver";

import {
  answerConfirm,
  clickWhenUncovered,
  launch,
  layoutKey,
  pickTarget,
  readState,
  recordAnimations,
  waitForLayout,
  WINDOWS,
} from "./harness.js";

/** @type {Awaited<ReturnType<typeof launch>>} */
let browser;
/** @type {import("selenium-webdriver").WebDriver} */
let driver;

before(async () => {
  browser = await launch();
  driver = browser.driver;
});
after(() => browser?.close());
beforeEach(() => browser.setUp(WINDOWS));

/** @param {number} windowId */
const mergeButton = (windowId) =>
  driver.findElement(By.css(`.card[data-window-id="${windowId}"] .merge-into`));

/** @param {string} script */
const page = (script) => driver.executeScript(script);

test("merge menu works with the keyboard", async () => {
  const { windows } = await readState(driver);
  const source = windows[1].id;
  await mergeButton(source).click();
  const menu = await page(`return {
    open: document.getElementById("merge-menu").matches(":popover-open"),
    title: document.getElementById("merge-menu-title").textContent,
    items: [...document.querySelectorAll("#merge-menu button")].map((item) => item.textContent),
    focused: document.activeElement.textContent,
    expanded: document.querySelector('[data-focus-key="merge-into:${source}"]').getAttribute("aria-expanded"),
  }`);
  assert.deepEqual(menu, {
    open: true,
    title: "Merge Window 2 into",
    items: ["Window 1 (Current)", "Window 3", "Window 4"],
    focused: "Window 1 (Current)",
    expanded: "true",
  });

  await driver.actions().sendKeys("").perform(); // Arrow down
  assert.equal(
    await page("return document.activeElement.textContent"),
    "Window 3",
  );
  await driver.actions().sendKeys("").perform(); // Escape
  assert.deepEqual(
    await page(`return {
      open: document.getElementById("merge-menu").matches(":popover-open"),
      focused: document.activeElement.dataset.focusKey,
    }`),
    { open: false, focused: `merge-into:${source}` },
  );

  await mergeButton(source).click();
  await mergeButton(source).click();
  assert.equal(
    await page(
      `return document.getElementById("merge-menu").matches(":popover-open")`,
    ),
    false,
    "a second click closes the menu",
  );
});

test("merges a window into another, and undoes only those two", async () => {
  const before = await readState(driver);
  const [, source, target, other] = before.windows;
  await pickTarget(driver, source.id, 3);
  assert.equal(
    await answerConfirm(driver, true),
    "Move Window 2 (3 tabs, 1 group) into Window 3?",
  );
  await driver.wait(
    async () => (await readState(driver)).windows.length === 3,
    10_000,
  );

  const merged = await readState(driver);
  assert.deepEqual(
    merged.windows.find((win) => win.id === target.id),
    { id: target.id, tabs: [...target.tabs, ...source.tabs], groups: 2 },
  );
  assert.deepEqual(
    merged.windows.filter((win) => win.id !== target.id),
    [before.windows[0], other],
    "other windows are untouched",
  );

  await clickWhenUncovered(driver, By.id("undo-merge"));
  const undone = await waitForLayout(driver, before);
  assert.equal(layoutKey(undone), layoutKey(before));
  for (const win of [before.windows[0], other]) {
    assert.deepEqual(
      undone.windows.find(({ id }) => id === win.id),
      win,
      "undo leaves other windows alone",
    );
  }
});

test("dragging a card onto another asks to merge", async () => {
  const before = await readState(driver);
  const [, source, target] = before.windows;
  const drag = await driver.executeScript(
    `const [source, target] = arguments;
    const dataTransfer = new DataTransfer();
    const fire = (node, type) => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
      node.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const card = (id) => document.querySelector('.card[data-window-id="' + id + '"]');
    fire(card(source).querySelector(".card-header"), "dragstart");
    const ownCard = fire(card(source).querySelector("li button"), "dragover");
    const otherCard = fire(card(target).querySelector("li button"), "dragover");
    return {
      types: [...dataTransfer.types],
      ownCard,
      otherCard,
      dragging: card(source).classList.contains("dragging"),
      dropTarget: card(target).classList.contains("drop-target"),
    };`,
    source.id,
    target.id,
  );
  assert.deepEqual(drag, {
    types: ["application/x-crosstab-window"],
    ownCard: false,
    otherCard: true,
    dragging: true,
    dropTarget: true,
  });

  // A tab event mid-drag must not replace the dragged card.
  await driver.executeAsyncScript(
    `const [windowId, done] = arguments;
    browser.tabs.create({ windowId, url: "about:blank", active: false }).then(() => done());`,
    target.id,
  );
  await driver.sleep(500);
  assert.equal(
    await page(`return document.querySelector(".card.dragging") !== null`),
    true,
  );

  // Not awaited, as the confirm() dialog blocks the script.
  driver
    .executeScript(
      `const dataTransfer = new DataTransfer();
      dataTransfer.setData("application/x-crosstab-window", "${source.id}");
      document.querySelector('.card[data-window-id="${target.id}"]').dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
      )`,
    )
    .catch(() => {});
  assert.equal(
    await answerConfirm(driver, false),
    "Move Window 2 (3 tabs, 1 group) into Window 3?",
  );
  await driver.executeScript(
    `document.querySelector('.card[data-window-id="${source.id}"] .card-header').dispatchEvent(new DragEvent("dragend", { bubbles: true }))`,
  );
  await driver.sleep(500);
  assert.equal(
    await page(
      `return document.querySelectorAll(".dragging, .drop-target").length`,
    ),
    0,
    "the pending render runs after the drag",
  );
  assert.equal((await readState(driver)).windows.length, before.windows.length);
});

test("merging the Crosstab window moves the view along", async () => {
  const before = await readState(driver);
  const [own, target] = before.windows;
  await pickTarget(driver, own.id, 2);
  assert.equal(
    await answerConfirm(driver, true),
    "Move Window 1 (2 tabs) into Window 2?",
  );
  await driver.wait(
    async () => (await readState(driver)).windows.length === 3,
    10_000,
  );

  const merged = await readState(driver);
  assert.deepEqual(
    merged.windows.find((win) => win.id === target.id)?.tabs,
    [...target.tabs, ...own.tabs],
    "the view keeps its place among the moved tabs",
  );
  assert.deepEqual(
    { ...merged.view, current: merged.current },
    {
      id: before.view.id,
      windowId: target.id,
      active: true,
      current: target.id,
    },
  );
  assert.equal(
    await driver.findElement(By.id("undo-merge")).isDisplayed(),
    true,
  );

  await clickWhenUncovered(driver, By.id("undo-merge"));
  const undone = await waitForLayout(driver, before);
  assert.equal(layoutKey(undone), layoutKey(before));
  assert.equal(undone.view.active, true);
  assert.equal(undone.current, undone.view.windowId);
});

test("the source card flows into the target", async () => {
  const { windows } = await readState(driver);
  await pickTarget(driver, windows[1].id, 3);
  await answerConfirm(driver, true);
  const animations = await recordAnimations(driver, 3);
  assert.equal(
    animations.get("::view-transition-group(merge-source)"),
    500,
    JSON.stringify([...animations]),
  );
});

test("the source card flows into the target despite reloads meanwhile", async () => {
  const { windows } = await readState(driver);
  // Slow loads, so a reload starts while the animated load is under way.
  await page(`
    const getAll = browser.windows.getAll;
    browser.windows.getAll = (...args) =>
      new Promise((resolve) => setTimeout(resolve, 1500)).then(() => getAll(...args));
    const id = setInterval(() => dispatchEvent(new Event("focus")), 30);
    setTimeout(() => clearInterval(id), 5000);
  `);
  await pickTarget(driver, windows[1].id, 3);
  await answerConfirm(driver, true);
  const animations = await recordAnimations(driver, 3);
  assert.equal(
    animations.get("::view-transition-group(merge-source)"),
    500,
    JSON.stringify([...animations]),
  );
});

/**
 * Runs the action with a search for tab "b2", the only match.
 *
 * @param {() => Promise<void>} action
 */
async function whileSearching(action) {
  await driver.findElement(By.id("search")).sendKeys("b2");
  try {
    await driver.wait(
      async () =>
        (await page(
          `return document.querySelectorAll("#cards .card").length`,
        )) === 1,
      5000,
    );
    await action();
  } finally {
    await driver.findElement(By.id("search-clear")).click();
  }
}

test("searching hides window merging", async () => {
  await whileSearching(async () => {
    assert.deepEqual(
      await page(`return {
        mergeButtons: document.querySelectorAll(".merge-into").length,
        draggableHeaders: document.querySelectorAll(".card-header[draggable='true']").length,
      }`),
      { mergeButtons: 0, draggableHeaders: 0 },
    );
  });
});

test("searching scopes Reorganise to matching tabs", async () => {
  const before = await readState(driver);
  const [own, reading] = before.windows;
  await whileSearching(async () => {
    await driver.findElement(By.id("reorganise")).click();
    await driver.findElement(By.id("merge")).click();
    assert.equal(
      await answerConfirm(driver, true),
      "Move 1 matching tab from 1 window into this window?",
    );
    const b2 = reading.tabs[1];
    const merged = await driver.wait(async () => {
      const state = await readState(driver);
      return state.windows[0].tabs.includes(b2) && state;
    }, 10_000);
    assert.deepEqual(merged.windows[0].tabs, [...own.tabs, b2]);
    assert.deepEqual(
      merged.windows[1].tabs,
      reading.tabs.filter((id) => id !== b2),
      "the other tabs stay",
    );
  });
});

test("dragging a tab onto another card moves it, undoably", async () => {
  const before = await readState(driver);
  const [, , target, source] = before.windows;
  const [moved, kept] = source.tabs;
  const dropped = await driver.executeScript(
    `const [tabId, targetId] = arguments;
    const dataTransfer = new DataTransfer();
    const fire = (node, type) => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
      node.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const tab = document.querySelector('button.tab[data-tab-id="' + tabId + '"]');
    const card = document.querySelector('.card[data-window-id="' + targetId + '"]');
    fire(tab, "dragstart");
    const result = {
      types: [...dataTransfer.types],
      ownCard: fire(tab, "dragover"),
      otherCard: fire(card.querySelector("li button"), "dragover"),
      dragging: tab.closest("li").classList.contains("dragging"),
    };
    fire(card, "drop");
    fire(tab, "dragend");
    return result;`,
    moved,
    target.id,
  );
  assert.deepEqual(dropped, {
    types: ["application/x-crosstab-tab"],
    ownCard: false,
    otherCard: true,
    dragging: true,
  });

  const after = await driver.wait(async () => {
    const state = await readState(driver);
    return state.windows[2].tabs.includes(moved) && state;
  }, 10_000);
  assert.deepEqual(after.windows[2].tabs, [...target.tabs, moved]);
  assert.deepEqual(after.windows[3].tabs, [kept]);

  await clickWhenUncovered(driver, By.id("undo-merge"));
  const undone = await waitForLayout(driver, before);
  assert.equal(layoutKey(undone), layoutKey(before));
});

test("tabs stay draggable while searching", async () => {
  await whileSearching(async () => {
    assert.equal(
      await page(
        `return document.querySelectorAll("button.tab[draggable='true']").length`,
      ),
      1,
    );
  });
});
