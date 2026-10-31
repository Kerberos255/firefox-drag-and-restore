/* Drag & Restore
 * SPDX-License-Identifier: MIT
 */
"use strict";

const DEFAULTS = Object.freeze({
  dragEnabled: true,
  dragTextSearch: false,
  dragImage: true,
  openInBackground: false,
  minDistance: 8
});

let settings = { ...DEFAULTS };
let dragState = null;

browser.storage.local.get(DEFAULTS).then((stored) => {
  settings = { ...DEFAULTS, ...stored };
});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  for (const key of Object.keys(DEFAULTS)) {
    if (changes[key]) settings[key] = changes[key].newValue;
  }
});

function elementFromEvent(event) {
  const node = event.composedPath?.()[0] ?? event.target;
  if (node instanceof Element) return node;
  return node?.parentElement ?? null;
}

function isEditableTarget(event) {
  const element = elementFromEvent(event);
  return Boolean(element?.closest("input, textarea, [contenteditable]"));
}

function firstUriLine(value) {
  if (!value) return "";
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#")) || "";
}

function dragPayload(event) {
  const element = elementFromEvent(event);
  if (!element) return null;

  const image = element.closest("img");
  const link = element.closest("a[href]");
  if (image?.src && link?.href) {
    return { kind: "linked-image", value: image.src, linkUrl: link.href };
  }
  if (image?.src) return { kind: "image", value: image.src };
  if (link?.href) return { kind: "link", value: link.href };

  const transfer = event.dataTransfer;
  const uri =
    firstUriLine(transfer?.getData("text/uri-list")) ||
    firstUriLine(transfer?.getData("text/x-moz-url"));

  if (uri) {
    return { kind: "link", value: uri };
  }

  const selection = window.getSelection()?.toString().trim();
  const text = selection || transfer?.getData("text/plain")?.trim();
  if (text) {
    return { kind: "text", value: text };
  }

  return null;
}

document.addEventListener(
  "dragstart",
  (event) => {
    if (!settings.dragEnabled || !event.isTrusted) {
      dragState = null;
      return;
    }

    const payload = dragPayload(event);
    if (!payload) {
      dragState = null;
      return;
    }

    dragState = {
      ...payload,
      startX: event.screenX,
      startY: event.screenY
    };
  },
  true
);

document.addEventListener(
  "dragover",
  (event) => {
    if (!settings.dragEnabled || !dragState) return;
    if (isEditableTarget(event) ||
        (dragState.kind === "text" && !settings.dragTextSearch) ||
        (dragState.kind === "image" && !settings.dragImage)) {
      dragState.lastEligibleOver = null;
      return;
    }

    // Some Firefox drag flows fire dragend without a drop event. Remember the
    // last eligible in-page position so we can recover that gesture safely.
    event.preventDefault();
    dragState.lastEligibleOver = {
      x: event.screenX,
      y: event.screenY,
      at: Date.now()
    };
  },
  true
);

function openDraggedContent(state) {
  browser.runtime.sendMessage({
    type: "drag-open",
    kind: state.kind,
    value: state.value,
    ...(state.kind === "linked-image" ? { linkUrl: state.linkUrl } : {})
  }).catch((error) => {
    console.warn("Drag & Restore: failed to open dragged content", error);
  });
}

document.addEventListener(
  "drop",
  (event) => {
    const state = dragState;
    dragState = null;

    if (!settings.dragEnabled || !state || isEditableTarget(event)) return;

    if (state.kind === "text" && !settings.dragTextSearch) return;
    if (state.kind === "image" && !settings.dragImage) return;

    const dx = event.screenX - state.startX;
    const dy = event.screenY - state.startY;
    const minDistance = Math.max(4, Number(settings.minDistance) || 8);

    if (dx * dx + dy * dy < minDistance * minDistance) return;

    event.preventDefault();
    event.stopPropagation();

    openDraggedContent(state);
  },
  true
);

document.addEventListener(
  "dragend",
  (event) => {
    const state = dragState;
    dragState = null;
    if (!state || !settings.dragEnabled || !state.lastEligibleOver) return;

    const over = state.lastEligibleOver;
    // Only recover a recent drag that ended at the last allowed in-page
    // destination. No fallback for off-page drops, editing targets, or an old
    // drag that was abandoned. A normal drop already clears dragState.
    if (Date.now() - over.at > 1000) return;
    if (event.screenX || event.screenY) {
      const distanceFromPageTarget = Math.hypot(event.screenX - over.x, event.screenY - over.y);
      if (distanceFromPageTarget > 50) return;
    }
    const distance = Math.hypot(over.x - state.startX, over.y - state.startY);
    const minDistance = Math.max(4, Number(settings.minDistance) || 8);
    if (distance < minDistance) return;

    openDraggedContent(state);
  },
  true
);

window.addEventListener("blur", () => {
  // A drag leaving Firefox should never create a new tab from dragend.
  dragState = null;
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") dragState = null;
}, true);
