# Crosstab

A Firefox extension that shows all open tabs across windows on one page, so you can find, group, deduplicate, mute, and close them.

## Features

- **Group by** window, domain, domain + window, tab group, loaded state, last accessed, or created (each day back to the same weekday last week, then by calendar week for a month, then by month). Grouped by tab group, pinned tabs get their own card, and **Ungrouped tabs** splits the tabs outside tab groups by window, domain, or both.
- **Sort by** recent activity, tab order, title, or URL, and **display** the title, URL, or both.
- **Search** by title or URL, with open domains suggested as you type. `is:duplicate` shows only duplicates, and `is:audio` only tabs playing audio or muted.
- **Duplicates** (same URL, ignoring the `#fragment`, in the same private or normal mode) get a duplicate badge with the number of copies. `about:` pages are not counted. Clicking a badge, or the header count of duplicated URLs with tabs to close, opens a dialog that goes through each duplicated URL (matching the search) and suggests which copy to keep: pinned, then in a tab group, then the active tab of a window, then loaded, then most recently used. The Crosstab tab in use is always kept, unless it is unpinned and another Crosstab tab is pinned: then neither counts as a duplicate. Choose another copy to keep, close all others or a single one, or skip the URL. **Undo** reopens the tabs closed this way.
- **Audio**: tabs playing audio or muted get a mute toggle, and the header shows how many there are. Clicking that count opens a panel to go to each tab, mute or unmute it, mute all, or show them in the list. Muted tabs count too, so they stay easy to unmute.
- **Click** a tab to switch to it, or close a single tab, or a whole group by clicking its tab count (with confirmation). The Crosstab tab in use, listed only when several are open, has no close button and stays open when closing its group.
- **Pinned tabs** are marked with a pin and listed first. By default they are kept open: they have no close button, and closing a group or duplicates leaves them open. Set **Pinned tabs** to "Allow closing" to close them like other tabs.
- **Reorganise > Move all tabs into this window** moves all tabs into the Crosstab window, with the Crosstab tab first. **Move windows into this window as tab groups** also puts each window's ungrouped tabs into a `Window N` tab group. Existing tab groups move as they are, and private windows are merged only with each other. While searching, only the matching tabs move: a tab group whose tabs all match moves whole, and the matching tabs of other groups move on their own. **Undo reorganise** restores the previous windows and groups while the Crosstab tab stays open.
- **Merge one window into another** (when grouped by window) by dragging its card header onto another window's card, or with the header's merge button (with confirmation). Its tabs and tab groups move as they are, to the end of the other window. It can be undone the same way, without affecting other windows. This is hidden while searching, as it would also move the tabs the search hides.
- **Move a tab to another window** (when grouped by window, also while searching) by dragging it onto that window's card. It moves to the end of that window, without confirmation, and can be undone the same way.
- **Mirror grouping as tab groups** (in any grouping other than window) turns the shown cards into tab groups in the Crosstab window, in card order, keeping the titles and colors of existing tab groups. Only tabs matching the search move, and pinned tabs stay. It can be undone the same way.
- Updates live as tabs change, and keeps items in place while the pointer is over them.

Clicking the toolbar button opens Crosstab, or moves it into the current window if it is already open.

## Notes

- Firefox has no tab creation timestamp, so Crosstab records one when a tab opens. Tabs opened before installing it show as "Unknown" under "Created".
- Tabs in private windows are listed (if the extension is allowed there) and their window is marked "(Private)".
- Unloaded tabs (for example restored with the session, or unloaded by Firefox) are dimmed, which can be turned off under Customize.
- Group by, Ungrouped tabs, Sort by, Display, Pinned tabs, and Mark unloaded tabs are remembered. Search resets when the page reloads.
- Until you choose a grouping, tabs are grouped by window, or by domain if they are all in one window.
- Crosstab collects no data. It needs the `tabs`, `tabGroups`, and `sessions` permissions.

## Development

Requires Node.js and Firefox 142 or later.

```sh
npm install
npm start      # run in a temporary Firefox profile
npm run check  # format, lint, type check, web-ext lint, tests
npm run test:e2e  # build, then drive it in headless Firefox
npm run build  # package into web-ext-artifacts/
```

## AMO listing

The listing description and links live in `amo-metadata.json` and are applied on every release. The icon and screenshots live in `listing/`. The `Listing` workflow uploads them whenever `listing/` or `amo-metadata.json` changes on `main`, or when run manually. It only sends what differs from the live listing, as AMO allows each account 10 changes per hour and 24 per day, shared with release submissions.

```sh
npm run screenshots  # recapture listing/screenshots/ in headless Firefox (needs network)
AMO_JWT_ISSUER=... AMO_JWT_SECRET=... npm run listing  # upload by hand, as the workflow does
AMO_JWT_ISSUER=... AMO_JWT_SECRET=... npm run listing -- --dry-run  # only print what would change
```

## Releasing

[release-please](https://github.com/googleapis/release-please) keeps a release PR open based on [conventional commits](https://www.conventionalcommits.org/). Merging it bumps the version, tags a GitHub release, and submits the extension to [AMO](https://addons.mozilla.org/) as a listed version, which is published once it passes review.

Signing needs the `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` repository secrets ([AMO API credentials](https://addons.mozilla.org/developers/addon/api/key/)).

## Credits

The pin icon is from [Lucide](https://lucide.dev/icons/pin) (ISC license), see [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES).
