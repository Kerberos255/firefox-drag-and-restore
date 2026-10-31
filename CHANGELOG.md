# Changelog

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
