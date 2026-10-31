import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const root = path.resolve(import.meta.dirname, "..");
const source = fs.readFileSync(path.join(root, "background.js"), "utf8");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listeners = {};
const on = (name) => ({ addListener(fn) { listeners[name] = fn; } });
const state = {
  settings: {}, windowId: 1, history: [], queries: [],
  restores: [], tabs: [], menus: [], titles: [],
  refreshCount: 0, activeRefreshes: 0, maxConcurrentRefreshes: 0
};
const browser = {
  storage: { local: { get: async (defaults) => ({ ...defaults, ...state.settings }) } },
  permissions: { contains: async () => true },
  tabs: {
    query: async ({ windowId }) => Array.from({ length: 4 }, (_, index) => ({ windowId, index })),
    create: async (options) => { state.tabs.push(options); return { id: 10 + state.tabs.length, ...options }; }
  },
  search: { query: async () => {} },
  sessions: {
    getRecentlyClosed: async ({ maxResults }) => {
      state.queries.push(maxResults);
      return state.history.slice(0, maxResults);
    },
    restore: async (id) => { state.restores.push(id); },
    onChanged: on("sessions")
  },
  windows: { getLastFocused: async () => ({ id: state.windowId }), onFocusChanged: on("focus") },
  menus: {
    removeAll: async () => {
      state.refreshCount++;
      state.activeRefreshes++;
      state.maxConcurrentRefreshes = Math.max(state.maxConcurrentRefreshes, state.activeRefreshes);
      await delay(12);
      state.activeRefreshes--;
      state.menus = [];
    },
    create: (item) => { state.menus.push(item); },
    onClicked: on("menusClicked")
  },
  action: { setTitle: async (x) => { state.titles.push(x.title); }, onClicked: on("actionClicked") },
  runtime: { onMessage: on("message"), onInstalled: on("installed"), onStartup: on("startup") },
  i18n: { getMessage: (key, subst) => key + (subst ? " (" + subst + ")" : "") }
};
const ctx = vm.createContext({ browser, console, URL });
vm.runInContext(source, ctx);
await delay(40);

const entry = (windowId, id) => ({ tab: { windowId, sessionId: id, title: "Tab " + id, url: "https://example.com/" + id } });
state.history = [entry(2, "B2"), entry(2, "B1"), entry(1, "A3"), entry(1, "A2"), entry(1, "A1")];
state.queries = [];
const recent = await ctx.getClosedTabs(1, 1);
assert.equal(recent.length, 1);
assert.equal(recent[0].tab.sessionId, "A3");
assert.equal(state.queries[0], 25, "must fetch 25 first before window filtering");

await ctx.restoreLatest(1);
assert.deepEqual(state.restores, ["A3"]);
state.restores = [];
await ctx.restoreAll(1);
assert.deepEqual(state.restores, ["A1", "A2", "A3"], "restore all only in selected window, oldest first");
state.restores = [];

state.windowId = 1;
await ctx.scheduleMenuRebuild();
assert.equal(state.menus.filter((x) => x.id?.startsWith("restore-session::")).length, 3);
assert.ok(state.titles.at(-1).includes("3"), "menu title should count selected window");
state.windowId = 2;
const firstRefresh = ctx.scheduleMenuRebuild();
listeners.sessions();
listeners.focus();
listeners.sessions();
await firstRefresh;
await delay(55);
assert.equal(state.maxConcurrentRefreshes, 1, "never rebuild menus concurrently");
assert.equal(state.menus.filter((x) => x.id?.startsWith("restore-session::")).length, 2);
assert.ok(state.titles.at(-1).includes("2"), "last menu should reflect focused window");

const sender = { tab: { windowId: 1, index: 2 } };
const image = "https://example.com/picture.png";
const link = "https://example.com/article";
async function open(preference, extraSettings = {}) {
  state.settings = { ...extraSettings, linkedImageAction: preference };
  state.tabs = [];
  await ctx.openDragTarget({ kind: "linked-image", value: image, linkUrl: link }, sender);
  return state.tabs.map(({ url, index, windowId }) => ({ url, index, windowId }));
}
assert.deepEqual(await open("image"), [{url:image,index:4,windowId:1}]);
assert.deepEqual(await open("link"), [{url:link,index:4,windowId:1}]);
assert.deepEqual(await open("both"), [{url:image,index:4,windowId:1},{url:link,index:5,windowId:1}]);
assert.deepEqual(await open("image", {dragImage:false}), [{url:link,index:4,windowId:1}]);
assert.deepEqual(await open("both", {newTabPosition:"after-current"}), [{url:image,index:3,windowId:1},{url:link,index:4,windowId:1}]);
state.tabs=[];
await ctx.openDragTarget({kind:"linked-image",value:link,linkUrl:link},sender);
assert.equal(state.tabs.length,1,"same image/link URL must open only once");
state.tabs=[];
await ctx.openDragTarget({kind:"linked-image",value:"javascript:alert(1)",linkUrl:link},sender);
assert.equal(state.tabs.length,1,"invalid image scheme must fall back to valid link");
assert.equal(state.tabs[0].url,link);

state.settings={dragImage:true};
state.tabs=[];
await ctx.openDragTarget({kind:"image",value:image},sender);
assert.equal(state.tabs.length,1,"unlinked images must retain their original behavior");
state.tabs=[];
await ctx.openDragTarget({kind:"link",value:link},sender);
assert.equal(state.tabs.length,1,"ordinary links must retain their original behavior");

console.log("Multiwindow restore, menu refresh serialization, and linked-image policy PASS");
