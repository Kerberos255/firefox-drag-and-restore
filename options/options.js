/* SPDX-License-Identifier: MIT */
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

const MIN_DISTANCE = 4;
const MAX_DISTANCE = 64;

function clampMinDistance(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return DEFAULTS.minDistance;
  const numeric = Math.round(Number(raw));
  if (!Number.isFinite(numeric)) return DEFAULTS.minDistance;
  return Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, numeric));
}

function getMessage(key, fallback = "") {
  return browser.i18n.getMessage(key) || fallback;
}

function localize() {
  for (const node of document.querySelectorAll("[data-i18n]")) {
    const value = getMessage(node.dataset.i18n);
    if (value) node.textContent = value;
  }
  const uiLang = browser.i18n.getUILanguage?.();
  if (uiLang) document.documentElement.lang = uiLang;

  const version = browser.runtime?.getManifest?.()?.version;
  const badge = document.getElementById("versionBadge");
  if (version && badge) {
    badge.textContent = `v${version}`;
    badge.hidden = false;
  }
}

function getRadioValue(name, fallback) {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : fallback;
}

function setRadioValue(name, value) {
  for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
    input.checked = input.value === value;
  }
}

function syncDistanceControls(rawValue) {
  const value = clampMinDistance(rawValue);
  const numberInput = document.getElementById("minDistance");
  const rangeInput = document.getElementById("minDistanceRange");
  numberInput.value = String(value);
  rangeInput.value = String(value);
  const pct = ((value - MIN_DISTANCE) / (MAX_DISTANCE - MIN_DISTANCE)) * 100;
  rangeInput.style.setProperty("--range-pct", `${pct.toFixed(1)}%`);

  const rulerFill = document.getElementById("previewRulerFill");
  const distanceValue = document.getElementById("previewDistanceValue");
  if (rulerFill) rulerFill.style.width = `${value}px`;
  if (distanceValue) distanceValue.textContent = `${value} px`;
  return value;
}

function syncDependentControls() {
  const dragEnabled = document.getElementById("dragEnabled").checked;
  const dragImage = document.getElementById("dragImage").checked;

  for (const group of document.querySelectorAll("[data-drag-dependent]")) {
    group.classList.toggle("is-disabled", !dragEnabled);
    for (const control of group.querySelectorAll("input, select, button")) {
      control.disabled = !dragEnabled;
    }
  }

  for (const row of document.querySelectorAll("[data-image-dependent]")) {
    row.classList.toggle("is-sub-disabled", dragEnabled && !dragImage);
    for (const control of row.querySelectorAll("input, select, button")) {
      control.disabled = !dragEnabled || !dragImage;
    }
  }
}

function syncPreview() {
  const browserEl = document.getElementById("previewBrowser");
  const modePill = document.getElementById("previewModePill");
  const summaryEl = document.getElementById("previewSummary");
  if (!browserEl || !modePill || !summaryEl) return;

  const dragEnabled = document.getElementById("dragEnabled").checked;
  const openInBackground = document.getElementById("openInBackground").checked;
  const newTabPosition = getRadioValue("newTabPosition", DEFAULTS.newTabPosition) === "after-current"
    ? "after-current" : "end";

  browserEl.dataset.position = newTabPosition;
  browserEl.dataset.mode = openInBackground ? "bg" : "fg";
  browserEl.classList.toggle("is-paused", !dragEnabled);

  if (!dragEnabled) {
    modePill.dataset.state = "paused";
    modePill.textContent = getMessage("previewModePaused", "已暂停");
    summaryEl.textContent = getMessage("previewSummaryPaused");
    return;
  }

  modePill.dataset.state = openInBackground ? "bg" : "fg";
  modePill.textContent = getMessage(openInBackground ? "previewModeBackground" : "previewModeForeground");

  const summaryKey = newTabPosition === "after-current"
    ? (openInBackground ? "previewSummaryAfterBg" : "previewSummaryAfterFg")
    : (openInBackground ? "previewSummaryEndBg" : "previewSummaryEndFg");
  summaryEl.textContent = getMessage(summaryKey);
}

async function load() {
  const settings = await browser.storage.local.get(DEFAULTS);
  const searchConsent = await browser.permissions.contains({
    data_collection: ["searchTerms"]
  });

  for (const key of ["dragEnabled", "dragImage", "openInBackground"]) {
    document.getElementById(key).checked = Boolean(settings[key]);
  }

  document.getElementById("dragTextSearch").checked =
    Boolean(settings.dragTextSearch && searchConsent);

  syncDistanceControls(settings.minDistance);

  const linkedAction = ["image", "link", "both"].includes(settings.linkedImageAction)
    ? settings.linkedImageAction : DEFAULTS.linkedImageAction;
  setRadioValue("linkedImageAction", linkedAction);

  const tabPosition = settings.newTabPosition === "after-current"
    ? "after-current" : DEFAULTS.newTabPosition;
  setRadioValue("newTabPosition", tabPosition);

  syncDependentControls();
  syncPreview();

  if (settings.dragTextSearch && !searchConsent) {
    await browser.storage.local.set({ dragTextSearch: false });
  }
}

let savedTimer;

function showStatus(messageKey, tone = "ok") {
  const saved = document.getElementById("saved");
  saved.textContent = getMessage(messageKey);
  saved.dataset.tone = tone;
  saved.classList.add("is-visible");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => {
    saved.classList.remove("is-visible");
  }, 1800);
}

async function saveOrdinarySettings() {
  const minDistance = syncDistanceControls(document.getElementById("minDistance").value);
  const linkedImageAction = getRadioValue("linkedImageAction", DEFAULTS.linkedImageAction);
  const newTabPosition = getRadioValue("newTabPosition", DEFAULTS.newTabPosition) === "after-current"
    ? "after-current" : "end";

  syncPreview();

  await browser.storage.local.set({
    dragEnabled: document.getElementById("dragEnabled").checked,
    dragImage: document.getElementById("dragImage").checked,
    linkedImageAction: ["image", "link", "both"].includes(linkedImageAction) ? linkedImageAction : "image",
    openInBackground: document.getElementById("openInBackground").checked,
    newTabPosition,
    minDistance
  });
  showStatus("savedMessage", "ok");
}

async function resetAllDefaults() {
  document.getElementById("dragEnabled").checked = DEFAULTS.dragEnabled;
  document.getElementById("dragImage").checked = DEFAULTS.dragImage;
  document.getElementById("openInBackground").checked = DEFAULTS.openInBackground;
  document.getElementById("dragTextSearch").checked = DEFAULTS.dragTextSearch;
  setRadioValue("linkedImageAction", DEFAULTS.linkedImageAction);
  setRadioValue("newTabPosition", DEFAULTS.newTabPosition);
  syncDistanceControls(DEFAULTS.minDistance);
  syncDependentControls();
  syncPreview();

  await browser.storage.local.set({ ...DEFAULTS });
  showStatus("resetDefaultsDone", "ok");
}

async function handleTextSearchToggle(event) {
  const checkbox = event.currentTarget;

  if (!checkbox.checked) {
    await browser.storage.local.set({ dragTextSearch: false });
    showStatus("savedMessage", "ok");
    return;
  }

  // This request is deliberately made inside the user's change event.
  const granted = await browser.permissions.request({
    data_collection: ["searchTerms"]
  });

  if (!granted) {
    checkbox.checked = false;
    await browser.storage.local.set({ dragTextSearch: false });
    showStatus("searchPermissionDenied", "warn");
    return;
  }

  await browser.storage.local.set({ dragTextSearch: true });
  showStatus("savedMessage", "ok");
}

document.addEventListener("DOMContentLoaded", async () => {
  localize();
  await load();

  document.getElementById("dragTextSearch").addEventListener(
    "change",
    (event) => handleTextSearchToggle(event).catch(console.error)
  );

  document.getElementById("dragEnabled").addEventListener("change", () => {
    syncDependentControls();
    saveOrdinarySettings().catch(console.error);
  });

  document.getElementById("dragImage").addEventListener("change", () => {
    syncDependentControls();
    saveOrdinarySettings().catch(console.error);
  });

  document.getElementById("openInBackground").addEventListener(
    "change",
    () => saveOrdinarySettings().catch(console.error)
  );

  for (const input of document.querySelectorAll('input[name="linkedImageAction"], input[name="newTabPosition"]')) {
    input.addEventListener("change", () => saveOrdinarySettings().catch(console.error));
  }

  const rangeInput = document.getElementById("minDistanceRange");
  const numberInput = document.getElementById("minDistance");
  rangeInput.addEventListener("input", () => {
    syncDistanceControls(rangeInput.value);
  });
  rangeInput.addEventListener("change", () => {
    syncDistanceControls(rangeInput.value);
    saveOrdinarySettings().catch(console.error);
  });
  numberInput.addEventListener("change", () => {
    saveOrdinarySettings().catch(console.error);
  });

  document.getElementById("resetDefaults").addEventListener("click", () => {
    resetAllDefaults().catch(console.error);
  });
});
