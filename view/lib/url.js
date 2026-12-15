/** @param {string} url */
export function domainOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol === "http:" || protocol === "https:") {
      return hostname.replace(/^www\./, "");
    }
    return protocol;
  } catch {
    return "(unknown)";
  }
}

/**
 * Tabs count as duplicates if their URLs match ignoring the fragment, and
 * they are in the same (private or normal) mode.
 *
 * @param {{url?: string, incognito?: boolean}} tab
 */
export function duplicateKey({ url = "", incognito = false }) {
  const key = url.split("#", 1)[0];
  // URLs have no spaces, so this cannot match a normal tab's key.
  return incognito ? `private ${key}` : key;
}

/**
 * The URL without the host for web pages, for use under a heading naming it.
 *
 * @param {string} url
 */
export function displayPath(url) {
  try {
    const { protocol, pathname, search, hash } = new URL(url);
    if (protocol === "http:" || protocol === "https:") {
      return pathname + search + hash;
    }
  } catch {
    // Fall through to the full URL.
  }
  return displayUrl(url);
}

/** @param {string} url */
export function displayUrl(url) {
  return url.replace(/^https?:\/\//, "");
}
