# Changelog

## 1.3.3 — 2026-12-15

- Promote the **Enable super drag** master switch to a full-width top bar and align the four cards beneath it in an equal-height 2×2 desktop grid so both columns stay flush on top and bottom edges.
- Unify section headers outside all cards across both columns, add subtle row dividers to the restore & tips card, and remove the redundant bottom privacy footnote from the settings page.
- Rename the recently closed tab fallback label from **Untitled tab** (`未命名标签页`) to **Internal or restricted page** (`内部或受限页面`) for closed tabs whose title and URL are withheld by Firefox (such as `about:` pages, extension pages, and restricted pages).

## 1.3.2 — 2026-12-14

- Switch the settings page to a dedicated standalone tab (`options_ui.open_in_tab: true`) with an asymmetric two-column desktop layout (collapsing cleanly on narrow windows), eliminating `about:addons` inline frame background seams across Firefox themes.
- Add a standalone brand header with SVG favicon, dynamic version badge, and a one-click **Reset defaults** action.
- Add a right-hand companion column featuring a live mini tab-bar preview (reflecting tab placement, foreground/background mode, and paused state in real time), a 1:1 pixel trigger-distance ruler, a compact restore & gesture quick guide, and a concise single-line local-privacy note.

## 1.3.1 — 2026-12-14

- Refine the inline `about:addons` settings UI to blend seamlessly with Firefox light and dark cards: remove the duplicate top brand header, replace nested warm-brown containers with clean neutral surfaces, refine toggle/segmented/slider controls, and use a borderless privacy footnote.
- Reorganize settings into **Drag targets** and **Tabs & trigger**, automatically disabling the linked-image choice when image dragging is turned off, and tighten option labels and descriptions in Chinese and English.
- Add explicit non-conflicting letter access keys (`U`, `L`, `A` on Windows/Linux Chinese UI; inline `&` keys in English) and real closed-tab counts to toolbar right-click menu items, preventing Firefox 159+ from auto-assigning ambiguous numeric access keys `(1)/(2)/(3)` to CJK menu labels while keeping macOS labels clean.
- Escape literal `&` characters in recently closed tab titles shown in the submenu so ampersands display properly.

## 1.3 — 2026-11-26

- Redesign the settings page with warm light/dark styling, toggle switches, segmented controls for linked-image and tab-position choices, a synced distance slider, disabled-state feedback when super drag is turned off, and status pills.
- Refresh the main extension icon (`icons/icon.svg`) with a terracotta browser-tab restore badge while preserving monochrome light/dark toolbar icons.
- Fix the toolbar tooltip closed-tab counter being capped at 8 instead of reflecting all available recent tabs in the current window (up to Firefox's 25-entry limit).
- Fix out-of-range minimum drag distance values not echoing the clamped value back to the input box.
- Avoid false-positive editable detection on `contenteditable="false"` elements, support `<picture>` / `srcset` images via `currentSrc`, and skip redundant menu rebuilds when focus leaves Firefox (`WINDOW_ID_NONE`).
- Activate only the first created tab when opening both image and link in foreground mode, and enforce POSIX paths in `tools/build.py`.

## 1.2 — 2026-10-31

- Fix current-window tab restoration when another window closed a tab more recently; restore and menu lists now filter the available 25-session history before applying smaller limits.
- Group options into Features and Drag behavior; use aligned dropdowns for image/link priority and new-tab placement. Existing defaults remain unchanged.
- Add a dropdown to choose image, link, or both when dragging an image nested inside a link. Existing image-first behavior remains the default.
- Improve drag reliability when Firefox ends a valid drag without sending a drop event; prevent duplicate opening and respect cancellation and editable areas.
- Preserve the original super-drag gesture and coalesce overlapping action-menu refreshes.


## 1.1 — 2026-09-11

- Added a setting for where dragged-content tabs open: after all tabs or immediately after the current tab.
- The new setting applies to dragged links, images, and optional dragged-text search results.
- Existing behavior remains the default (`After all tabs`).

## 1.0 — 2026-09-10

Initial public release.

- Super drag for links and images.
- Optional drag-to-search for selected text using Firefox's configured search engine.
- Restore the most recently closed tab from the toolbar button.
- Right-click the toolbar button to restore a recent tab or restore all recent closed tabs.
- Settings for drag behavior, image dragging, background tabs, text search, and minimum drag distance.
- Light and dark toolbar icons.
- Simplified Chinese and English localization.
