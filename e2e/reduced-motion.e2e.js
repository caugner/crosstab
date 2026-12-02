import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import {
  answerConfirm,
  launch,
  pickTarget,
  readState,
  recordAnimations,
  WINDOWS,
} from "./harness.js";

/** @type {Awaited<ReturnType<typeof launch>>} */
let browser;

// A browser of its own, as the preference is set at launch.
before(async () => {
  browser = await launch({ reducedMotion: true });
  await browser.setUp(WINDOWS);
});
after(() => browser?.close());

test("merging does not animate with reduced motion", async () => {
  const { driver } = browser;
  const { windows } = await readState(driver);
  await pickTarget(driver, windows[1].id, 3);
  await answerConfirm(driver, true);
  assert.deepEqual([...(await recordAnimations(driver, 3))], []);
});
