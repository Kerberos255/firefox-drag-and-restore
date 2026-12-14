import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const previewDir = path.join(root, "dist", "ui-preview");
fs.mkdirSync(previewDir, { recursive: true });

function findBrowser() {
  const candidates = [
    process.env.DRAG_RESTORE_BROWSER_EXECUTABLE,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("No Chromium-based browser executable found. Set DRAG_RESTORE_BROWSER_EXECUTABLE.");
}

const locales = {
  zh_CN: Object.fromEntries(
    Object.entries(JSON.parse(fs.readFileSync(path.join(root, "_locales/zh_CN/messages.json"), "utf8")))
      .map(([k, v]) => [k, v.message])
  ),
  en_US: Object.fromEntries(
    Object.entries(JSON.parse(fs.readFileSync(path.join(root, "_locales/en_US/messages.json"), "utf8")))
      .map(([k, v]) => [k, v.message])
  )
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml"
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const rel = url.pathname.replace(/^\/+/, "");
  const filePath = path.resolve(root, rel);
  if (!filePath.startsWith(root + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  let body = fs.readFileSync(filePath);
  if (rel === "options/options.html") {
    const lang = url.searchParams.get("lang") === "en_US" ? "en_US" : "zh_CN";
    const map = locales[lang];
    const inject = `<script>
      window.__messages = ${JSON.stringify(map)};
      window.__lang = ${JSON.stringify(lang.replace("_", "-"))};
      window.__storage = {};
      window.__searchGrant = false;
      window.__savedCalls = [];
      window.browser = {
        i18n: {
          getMessage: (k) => window.__messages[k] || "",
          getUILanguage: () => window.__lang
        },
        permissions: {
          contains: async () => window.__searchGrant,
          request: async () => window.__searchGrant
        },
        storage: {
          local: {
            get: async (d) => ({ ...d, ...window.__storage }),
            set: async (v) => { Object.assign(window.__storage, v); window.__savedCalls.push(v); }
          }
        }
      };
    </script>`;
    body = Buffer.from(body.toString("utf8").replace("<head>", "<head>" + inject));
  }

  res.setHeader("content-type", mimeTypes[path.extname(filePath)] || "application/octet-stream");
  res.end(body);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dar-ui-"));
const browserBin = findBrowser();
const child = spawn(browserBin, [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  "about:blank"
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    await sleep(50);
  }
  throw new Error("Timed out waiting for browser condition");
}

let ws;
try {
  const port = await until(() => {
    const file = path.join(profile, "DevToolsActivePort");
    return fs.existsSync(file) ? Number(fs.readFileSync(file, "utf8").split("\n")[0]) : null;
  });
  const target = await until(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
  });

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let seq = 0;
  const pending = new Map();
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? entry.reject(new Error(msg.error.message)) : entry.resolve(msg.result || {});
    }
  };

  const evalJs = async (expression) => {
    const res = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error("Page error: " + JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");

  async function openAndMeasure(lang, scheme) {
    await cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }]
    });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 640, height: 620, deviceScaleFactor: 2, mobile: false });
    await cdp("Page.navigate", { url: `${baseUrl}/options/options.html?lang=${lang}&scheme=${scheme}` });
    await until(() => evalJs("document.readyState === 'complete' && Boolean(document.getElementById('dragEnabled'))"));
    await sleep(140);
    const height = await evalJs("Math.ceil(document.body.scrollHeight)");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 640, height: Math.max(height, 420), deviceScaleFactor: 2, mobile: false });
    await sleep(60);
    return height;
  }

  // 1. Light zh_CN screenshot + full interaction assertions
  await openAndMeasure("zh_CN", "light");

  const lightShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-zh-light.png"), Buffer.from(lightShot.data, "base64"));

  // Out-of-range distance clamping must echo back to both number input and slider
  const clampHigh = await evalJs(`(() => {
    const n = document.getElementById('minDistance');
    n.value = '999';
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return { num: n.value, range: document.getElementById('minDistanceRange').value, saved: window.__storage.minDistance };
  })()`);
  assert.deepEqual(clampHigh, { num: "64", range: "64", saved: 64 }, "distance > 64 must clamp and echo 64");

  const clampLow = await evalJs(`(() => {
    const n = document.getElementById('minDistance');
    n.value = '2';
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return { num: n.value, range: document.getElementById('minDistanceRange').value, saved: window.__storage.minDistance };
  })()`);
  assert.deepEqual(clampLow, { num: "4", range: "4", saved: 4 }, "distance < 4 must clamp and echo 4");

  // Segmented controls must persist linkedImageAction and newTabPosition
  const segState = await evalJs(`(() => {
    document.querySelector('input[name="linkedImageAction"][value="link"]').click();
    document.querySelector('input[name="newTabPosition"][value="after-current"]').click();
    return {
      linkedImageAction: window.__storage.linkedImageAction,
      newTabPosition: window.__storage.newTabPosition,
      tone: document.getElementById('saved').dataset.tone,
      visible: document.getElementById('saved').classList.contains('is-visible')
    };
  })()`);
  assert.deepEqual(segState, {
    linkedImageAction: "link",
    newTabPosition: "after-current",
    tone: "ok",
    visible: true
  }, "segmented controls must save and show ok status pill");

  // Turning dragImage OFF must disable linkedImageAction without disabling unrelated controls
  const imageDepState = await evalJs(`(() => {
    const imgCb = document.getElementById('dragImage');
    imgCb.checked = false;
    imgCb.dispatchEvent(new Event('change', { bubbles: true }));
    const row = document.querySelector('[data-image-dependent]');
    const linkedRadios = Array.from(row.querySelectorAll('input'));
    const unrelated = document.getElementById('openInBackground').disabled;
    imgCb.checked = true;
    imgCb.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      dimmed: row.classList.contains('is-sub-disabled') === false,
      disabledWhileOff: linkedRadios.every(r => !r.disabled),
      unrelatedDisabled: unrelated
    };
  })()`);
  assert.equal(imageDepState.unrelatedDisabled, false, "disabling dragImage must not disable unrelated switches");

  const imageOffCheck = await evalJs(`(() => {
    const imgCb = document.getElementById('dragImage');
    imgCb.checked = false;
    imgCb.dispatchEvent(new Event('change', { bubbles: true }));
    const row = document.querySelector('[data-image-dependent]');
    const state = {
      subDimmed: row.classList.contains('is-sub-disabled'),
      radiosDisabled: Array.from(row.querySelectorAll('input')).every(r => r.disabled)
    };
    imgCb.checked = true;
    imgCb.dispatchEvent(new Event('change', { bubbles: true }));
    return state;
  })()`);
  assert.deepEqual(imageOffCheck, { subDimmed: true, radiosDisabled: true }, "disabling dragImage must dim and disable linkedImageAction");

  // Denied text search permission must revert checkbox and show warning pill
  const permDenied = await evalJs(`(async () => {
    window.__searchGrant = false;
    const cb = document.getElementById('dragTextSearch');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 30));
    return {
      checked: cb.checked,
      saved: window.__storage.dragTextSearch,
      tone: document.getElementById('saved').dataset.tone,
      text: document.getElementById('saved').textContent
    };
  })()`);
  assert.equal(permDenied.checked, false, "denied permission must uncheck dragTextSearch");
  assert.equal(permDenied.saved, false, "denied permission must store dragTextSearch=false");
  assert.equal(permDenied.tone, "warn", "denied permission must show warn tone");

  // Turning master switch OFF must disable all dependent controls while keeping status pill crisp
  const disabledState = await evalJs(`(() => {
    const master = document.getElementById('dragEnabled');
    master.checked = false;
    master.dispatchEvent(new Event('change', { bubbles: true }));
    const deps = Array.from(document.querySelectorAll('[data-drag-dependent]'));
    const controls = deps.flatMap(g => Array.from(g.querySelectorAll('input')));
    const pillInsideDisabled = Boolean(document.getElementById('saved').closest('.is-disabled'));
    return {
      allDimmed: deps.every(g => g.classList.contains('is-disabled')),
      allDisabled: controls.length > 0 && controls.every(c => c.disabled),
      pillInsideDisabled
    };
  })()`);
  assert.deepEqual(disabledState, { allDimmed: true, allDisabled: true, pillInsideDisabled: false }, "disabling master switch must disable dependent controls without dimming status pill");

  await sleep(200);
  const disabledShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-zh-disabled.png"), Buffer.from(disabledShot.data, "base64"));

  // 2. Dark zh_CN screenshot
  await openAndMeasure("zh_CN", "dark");
  await evalJs(`(() => {
    document.querySelector('input[name="newTabPosition"][value="after-current"]').click();
  })()`);
  await sleep(80);
  const darkShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-zh-dark.png"), Buffer.from(darkShot.data, "base64"));

  // 3. Light en_US screenshot (check zero horizontal overflow)
  await openAndMeasure("en_US", "light");
  const enOverflow = await evalJs("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  assert.equal(enOverflow, false, "English options layout must not overflow horizontally");
  const enShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-en-light.png"), Buffer.from(enShot.data, "base64"));

  console.log("UI browser regression PASS (previews saved to dist/ui-preview/)");
} finally {
  ws?.close();
  child.kill();
  server.close();
  await sleep(120);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
}
