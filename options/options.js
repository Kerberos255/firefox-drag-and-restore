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

function localize() {
  for (const node of document.querySelectorAll("[data-i18n]")) {
    const value = browser.i18n.getMessage(node.dataset.i18n);
    if (value) node.textContent = value;
  }
  const uiLang = browser.i18n.getUILanguage?.();
  if (uiLang) document.documentElement.lang = uiLang;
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

  if (settings.dragTextSearch && !searchConsent) {
    await browser.storage.local.set({ dragTextSearch: false });
  }
}

let savedTimer;

function showStatus(messageKey, tone = "ok") {
  const saved = document.getElementById("saved");
  saved.textContent = browser.i18n.getMessage(messageKey);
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
});
