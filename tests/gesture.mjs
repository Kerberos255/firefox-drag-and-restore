import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../content/drag.js", import.meta.url), "utf8");
const events = new Map();
const windowEvents = new Map();
const messages = [];

let storageChanged = null;

class Element {
  constructor({ editable = false, contentEditableAttr = null, image = null, link = { href: "https://example.org/target" } } = {}) {
    this.editable = editable;
    this.isContentEditable = editable && contentEditableAttr !== "false";
    this.contentEditableAttr = contentEditableAttr;
    this.image = image;
    this.link = link;
  }
  closest(selector) {
    if (selector.includes("input, textarea")) {
      if (this.contentEditableAttr === "false") return null;
      return this.editable ? this : null;
    }
    if (selector === "img") return this.image;
    if (selector === "a[href]") return this.link;
    return null;
  }
}

const browser = {
  storage: {
    local: { get: async (defaults) => defaults },
    onChanged: { addListener(fn) { storageChanged = fn; } }
  },
  runtime: { sendMessage: async (message) => { messages.push(message); } }
};
const context = vm.createContext({
  browser, Element, console, Date, Math,
  document: { addEventListener(name, fn) { events.set(name, fn); } },
  window: {
    addEventListener(name, fn) { windowEvents.set(name, fn); },
    getSelection: () => null
  }
});
vm.runInContext(source, context);
await Promise.resolve();

function event(x, y, opts = {}) {
  const node = new Element(typeof opts === "boolean" ? { editable: opts } : opts);
  return {
    screenX: x, screenY: y, isTrusted: true,
    composedPath: () => [node], target: node,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    dataTransfer: { getData: () => "" }
  };
}

function drag(releaseViaDrop, { editable = false, escape = false, nodeOpts = {} } = {}) {
  const initial = messages.length;
  const opts = { editable, ...nodeOpts };
  events.get("dragstart")(event(10, 10, opts));
  events.get("dragover")(event(90, 90, opts));
  if (escape) events.get("keydown")({ key: "Escape" });
  if (releaseViaDrop) events.get("drop")(event(90, 90, opts));
  events.get("dragend")(event(90, 90));
  return messages.length - initial;
}

assert.equal(drag(true), 1, "normal drop must open exactly once");
assert.equal(drag(false), 1, "missing drop must be recovered");
assert.equal(drag(false, { editable: true }), 0, "editable area must not open");
assert.equal(drag(false, { escape: true }), 0, "Esc must cancel the gesture");
assert.equal(messages[0].kind, "link");
assert.equal(messages[1].value, "https://example.org/target");

// Non-editable contenteditable="false" container must still allow drag-open.
assert.equal(
  drag(true, { nodeOpts: { editable: false, contentEditableAttr: "false" } }),
  1,
  'contenteditable="false" must not block drag gestures'
);

// Picture/srcset images exposing currentSrc with empty src must open via currentSrc.
assert.equal(
  drag(true, { nodeOpts: { image: { src: "", currentSrc: "https://example.org/pic.webp" }, link: null } }),
  1,
  "img.currentSrc must be detected when img.src is empty"
);
assert.equal(messages.at(-1).kind, "image");
assert.equal(messages.at(-1).value, "https://example.org/pic.webp");

// Clearing a storage key (newValue: undefined) must fall back to DEFAULTS instead of disabling drag.
storageChanged({ dragEnabled: { newValue: undefined }, minDistance: { newValue: undefined } }, "local");
assert.equal(drag(true), 1, "cleared storage values must fall back to defaults");

console.log("Drag gesture regression PASS");
