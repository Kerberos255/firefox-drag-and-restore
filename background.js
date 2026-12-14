/* Drag & Restore
 * SPDX-License-Identifier: MIT
 */
"use strict";

const DEFAULTS = Object.freeze({
  dragEnabled: true,
  dragTextSearch: false,
  dragImage: true,
  linkedImageAction: "image",
  openInBackground: false,
  newTabPosition: "end",
  minDistance: 8
});

const MENU_PREFIX = "restore-session::";
const MENU_RESTORE_LATEST = "restore-latest";
const MENU_RESTORE_ALL = "restore-all";

async function getSettings() {
  return { ...DEFAULTS, ...(await browser.storage.local.get(DEFAULTS)) };
}

function validOpenableUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol);
  } catch {
    return false;
  }
}

async function createTabOptions(settings, sender, extra = {}) {
  const options = {
    ...extra,
    active: !settings.openInBackground
  };

  if (!sender?.tab) return options;

  options.windowId = sender.tab.windowId;

  if (settings.newTabPosition === "after-current") {
    options.index = sender.tab.index + 1;
  } else {
    // tabs.query() does not require the broad "tabs" permission when only
    // non-sensitive properties such as windowId/index are used.
    const tabs = await browser.tabs.query({ windowId: sender.tab.windowId });
    options.index = tabs.length;
  }

  return options;
}

async function openDragTarget(message, sender) {
  const settings = await getSettings();
  if (!settings.dragEnabled) return;

  const { kind, value } = message;
  if (typeof value !== "string" || !value.trim()) return;

  if (kind === "text") {
    if (!settings.dragTextSearch) return;

    const allowed = await browser.permissions.contains({
      data_collection: ["searchTerms"]
    });
    if (!allowed) return;

    const tab = await browser.tabs.create(await createTabOptions(settings, sender));
    await browser.search.query({
      text: value.trim(),
      tabId: tab.id
    });
    return;
  }

  if (kind === "linked-image") {
    const imageUrl = settings.dragImage && validOpenableUrl(value) ? value : null;
    const linkUrl = validOpenableUrl(message.linkUrl) ? message.linkUrl : null;
    const preference = ["image", "link", "both"].includes(settings.linkedImageAction)
      ? settings.linkedImageAction : "image";

    // Preserve image-first behavior; disabled image dragging falls back to links.
    const ordered = preference === "link"
      ? [linkUrl, imageUrl]
      : [imageUrl, linkUrl];
    const chosen = preference === "both"
      ? [...new Set(ordered.filter(Boolean))]
      : ordered.filter(Boolean).slice(0, 1);
    if (!chosen.length) return;
    const base = await createTabOptions(settings, sender);
    for (const [offset, url] of chosen.entries()) {
      await browser.tabs.create({
        ...base,
        active: base.active && offset === 0,
        ...(Number.isInteger(base.index) ? { index: base.index + offset } : {}),
        url
      });
    }
    return;
  }

  if (kind === "image" && !settings.dragImage) return;
  if ((kind === "link" || kind === "image") && validOpenableUrl(value)) {
    await browser.tabs.create(await createTabOptions(settings, sender, { url: value }));
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== "drag-open") return undefined;
  return openDragTarget(message, sender).catch(console.error);
});

async function getClosedTabs(windowId, maxResults = 25) {
  // Firefox only exposes up to 25 most-recent sessions per query globally.
  // Filter by window *after* fetching them, then apply the requested limit.
  const sessions = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
  return sessions
    .filter((session) => session.tab && (windowId == null || session.tab.windowId === windowId))
    .slice(0, Math.max(0, Math.min(25, maxResults)));
}

async function getFocusedWindowId() {
  try {
    const win = await browser.windows.getLastFocused();
    return win?.id;
  } catch {
    return undefined;
  }
}

async function restoreLatest(windowId) {
  const [session] = await getClosedTabs(windowId, 1);
  if (session?.tab?.sessionId) {
    await browser.sessions.restore(session.tab.sessionId);
  }
}

async function restoreAll(windowId) {
  const sessions = await getClosedTabs(windowId);
  for (const session of sessions.reverse()) {
    if (session?.tab?.sessionId) {
      await browser.sessions.restore(session.tab.sessionId);
    }
  }
}

let isMacPlatformPromise = null;

function isMacPlatform() {
  if (!isMacPlatformPromise) {
    isMacPlatformPromise = browser.runtime?.getPlatformInfo
      ? browser.runtime.getPlatformInfo().then((info) => info?.os === "mac").catch(() => false)
      : Promise.resolve(false);
  }
  return isMacPlatformPromise;
}

function hasExplicitAccessKey(title) {
  return /(?:^|[^&])(?:&&)*&(?!&|%s\b)\S/.test(title);
}

function formatMenuTitle(title, accessKey, isMac) {
  if (!title || !accessKey || isMac || hasExplicitAccessKey(title)) {
    return title;
  }
  return `${title}(&${accessKey})`;
}

async function rebuildActionMenu() {
  const [windowId, isMac] = await Promise.all([
    getFocusedWindowId(),
    isMacPlatform()
  ]);
  const sessions = await getClosedTabs(windowId);
  const count = String(sessions.length);

  await browser.menus.removeAll();

  browser.menus.create({
    id: MENU_RESTORE_LATEST,
    contexts: ["action"],
    title: formatMenuTitle(browser.i18n.getMessage("restoreLatestMenu"), "U", isMac),
    enabled: sessions.length > 0
  });

  if (sessions.length > 0) {
    const recentTitle = browser.i18n.getMessage("recentTabsMenuWithCount", count)
      || browser.i18n.getMessage("recentTabsMenu");
    browser.menus.create({
      id: "recent-tabs",
      contexts: ["action"],
      title: formatMenuTitle(recentTitle, "L", isMac)
    });

    for (const session of sessions.slice(0, 8)) {
      const rawTitle = session.tab.title || session.tab.url || browser.i18n.getMessage("untitledTab");
      const clipped = rawTitle.length > 70 ? `${rawTitle.slice(0, 67)}…` : rawTitle;
      browser.menus.create({
        id: MENU_PREFIX + session.tab.sessionId,
        parentId: "recent-tabs",
        contexts: ["action"],
        title: clipped.replace(/&/g, "&&")
      });
    }
  }

  browser.menus.create({
    id: "separator",
    contexts: ["action"],
    type: "separator"
  });

  const restoreAllTitle = sessions.length > 0
    ? (browser.i18n.getMessage("restoreAllMenuWithCount", count) || browser.i18n.getMessage("restoreAllMenu"))
    : browser.i18n.getMessage("restoreAllMenu");

  browser.menus.create({
    id: MENU_RESTORE_ALL,
    contexts: ["action"],
    title: formatMenuTitle(restoreAllTitle, "A", isMac),
    enabled: sessions.length > 0
  });

  await browser.action.setTitle({
    title: sessions.length
      ? browser.i18n.getMessage("actionTitleWithCount", count)
      : browser.i18n.getMessage("actionTitle")
  });
}

browser.action.onClicked.addListener((tab) => {
  restoreLatest(tab?.windowId).catch(console.error);
});

browser.menus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);

  if (id === MENU_RESTORE_LATEST) {
    restoreLatest(tab?.windowId).catch(console.error);
    return;
  }

  if (id === MENU_RESTORE_ALL) {
    restoreAll(tab?.windowId).catch(console.error);
    return;
  }

  if (id.startsWith(MENU_PREFIX)) {
    const sessionId = id.slice(MENU_PREFIX.length);
    browser.sessions.restore(sessionId).catch(console.error);
  }
});

// Serialize menu rebuilding and coalesce bursty focus/session changes.
let menuUpdating = false;
let menuRefreshRequested = false;
async function scheduleMenuRebuild() {
  menuRefreshRequested = true;
  if (menuUpdating) return;
  menuUpdating = true;
  try {
    while (menuRefreshRequested) {
      menuRefreshRequested = false;
      try {
        await rebuildActionMenu();
      } catch (error) {
        console.error("Drag & Restore menu refresh failed", error);
      }
    }
  } finally {
    menuUpdating = false;
  }
}

browser.sessions.onChanged.addListener(() => { scheduleMenuRebuild(); });
browser.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === -1 || (browser.windows.WINDOW_ID_NONE != null && windowId === browser.windows.WINDOW_ID_NONE)) {
    return;
  }
  scheduleMenuRebuild();
});
browser.runtime.onInstalled.addListener(() => { scheduleMenuRebuild(); });
browser.runtime.onStartup.addListener(() => { scheduleMenuRebuild(); });

// Also initialize when the background event page is first created.
scheduleMenuRebuild();
