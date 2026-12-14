import assert from "node:assert/strict";
import { test } from "node:test";

import { hasChoice, readChoice, readFlag } from "../view/lib/settings.js";

test("readChoice", async (t) => {
  const choices = ["window", "domain"];
  const cases = [
    { name: "stored choice", stored: "domain", expected: "domain" },
    { name: "nothing stored", stored: null, expected: "window" },
    { name: "choice no longer offered", stored: "color", expected: "window" },
    { name: "inherited property name", stored: "toString", expected: "window" },
  ];
  for (const { name, stored, expected } of cases) {
    await t.test(name, () => {
      const storage = { getItem: () => stored };
      assert.equal(readChoice(storage, "groupBy", choices), expected);
    });
  }
});

test("readFlag", async (t) => {
  const cases = [
    { name: "stored true", stored: "true", fallback: false, expected: true },
    { name: "stored false", stored: "false", fallback: true, expected: false },
    { name: "nothing stored", stored: null, fallback: true, expected: true },
    { name: "garbage", stored: "yes", fallback: false, expected: false },
  ];
  for (const { name, stored, fallback, expected } of cases) {
    await t.test(name, () => {
      const storage = { getItem: () => stored };
      assert.equal(readFlag(storage, "markUnloaded", fallback), expected);
    });
  }
});

test("hasChoice", async (t) => {
  const choices = ["window", "domain"];
  const cases = [
    { name: "stored choice", stored: "domain", expected: true },
    { name: "nothing stored", stored: null, expected: false },
    { name: "choice no longer offered", stored: "color", expected: false },
    { name: "inherited property name", stored: "toString", expected: false },
  ];
  for (const { name, stored, expected } of cases) {
    await t.test(name, () => {
      const storage = { getItem: () => stored };
      assert.equal(hasChoice(storage, "groupBy", choices), expected);
    });
  }
});
