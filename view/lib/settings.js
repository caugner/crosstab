/**
 * Reads a persisted choice, falling back to the first one if it is missing
 * or no longer offered.
 *
 * @param {Pick<Storage, "getItem">} storage
 * @param {string} key
 * @param {readonly string[]} choices
 */
export function readChoice(storage, key, choices) {
  return hasChoice(storage, key, choices)
    ? /** @type {string} */ (storage.getItem(key))
    : choices[0];
}

/**
 * Whether a choice is persisted that is still offered.
 *
 * @param {Pick<Storage, "getItem">} storage
 * @param {string} key
 * @param {readonly string[]} choices
 */
export function hasChoice(storage, key, choices) {
  const value = storage.getItem(key);
  return value !== null && choices.includes(value);
}

/**
 * Reads a persisted on/off setting, falling back to `fallback` if it is
 * missing or not stored by `String(boolean)`.
 *
 * @param {Pick<Storage, "getItem">} storage
 * @param {string} key
 * @param {boolean} fallback
 */
export function readFlag(storage, key, fallback) {
  const value = storage.getItem(key);
  return value === "true" ? true : value === "false" ? false : fallback;
}
