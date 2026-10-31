import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../content/drag.js", import.meta.url), "utf8");
const events = new Map();
const windowEvents = new Map();
const messages = [];

class Element {
  constructor({ editable = false } = {}) { this.editable = editable; }
  closest(selector) {
    if (selector.includes("input, textarea")) return this.editable ? this : null;
    if (selector === "img") return null;
    if (selector === "a[href]") return { href: "https://example.org/target" };
    return null;
  }
}

const browser = {
  storage: { local: { get: async (defaults) => defaults }, onChanged: { addListener() {} } },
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

function event(x, y, editable = false) {
  const node = new Element({ editable });
  return {
    screenX: x, screenY: y, isTrusted: true,
    composedPath: () => [node], target: node,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    dataTransfer: { getData: () => "" }
  };
}

function drag(releaseViaDrop, { editable = false, escape = false } = {}) {
  const initial = messages.length;
  events.get("dragstart")(event(10, 10));
  events.get("dragover")(event(90, 90, editable));
  if (escape) events.get("keydown")({ key: "Escape" });
  if (releaseViaDrop) events.get("drop")(event(90, 90, editable));
  events.get("dragend")(event(90, 90));
  return messages.length - initial;
}

assert.equal(drag(true), 1, "normal drop must open exactly once");
assert.equal(drag(false), 1, "missing drop must be recovered");
assert.equal(drag(false, { editable: true }), 0, "editable area must not open");
assert.equal(drag(false, { escape: true }), 0, "Esc must cancel the gesture");
assert.equal(messages[0].kind, "link");
assert.equal(messages[1].value, "https://example.org/target");
console.log("Drag gesture regression PASS");
