import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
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
      window.__manifestVersion = ${JSON.stringify(manifest.version)};
      window.__storage = {};
      window.__searchGrant = false;
      window.__savedCalls = [];
      window.browser = {
        runtime: {
          getManifest: () => ({ version: window.__manifestVersion })
        },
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

  async function openAndMeasure(lang, scheme, width = 1120) {
    await cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }]
    });
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: 760, deviceScaleFactor: 2, mobile: false });
    await cdp("Page.navigate", { url: `${baseUrl}/options/options.html?lang=${lang}&scheme=${scheme}` });
    await until(() => evalJs("document.readyState === 'complete' && document.querySelector('.brand-icon')?.complete"));
    await sleep(140);
    const height = await evalJs("Math.ceil(document.querySelector('.shell').getBoundingClientRect().height)");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: Math.max(height, 680), deviceScaleFactor: 2, mobile: false });
    await sleep(60);
    return height;
  }

  // 1. Light zh_CN desktop standalone screenshot + full interaction assertions
  await openAndMeasure("zh_CN", "light", 1120);
  const headerInfo = await evalJs(`(() => {
    const img = document.querySelector('.brand-icon');
    const badge = document.getElementById('versionBadge');
    return {
      iconOk: img.complete && img.naturalWidth > 0,
      version: badge.textContent,
      visible: !badge.hidden
    };
  })()`);
  assert.deepEqual(headerInfo, { iconOk: true, version: `v${manifest.version}`, visible: true }, "brand icon and version badge must render");

  const lightShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-zh-light.png"), Buffer.from(lightShot.data, "base64"));

  // Out-of-range distance clamping must echo back to input, slider, and live 1:1 ruler
  const clampHigh = await evalJs(`(() => {
    const n = document.getElementById('minDistance');
    n.value = '999';
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      num: n.value,
      range: document.getElementById('minDistanceRange').value,
      ruler: document.getElementById('previewRulerFill').style.width,
      saved: window.__storage.minDistance
    };
  })()`);
  assert.deepEqual(clampHigh, { num: "64", range: "64", ruler: "64px", saved: 64 }, "distance > 64 must clamp and echo 64");

  const clampLow = await evalJs(`(() => {
    const n = document.getElementById('minDistance');
    n.value = '2';
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      num: n.value,
      range: document.getElementById('minDistanceRange').value,
      ruler: document.getElementById('previewRulerFill').style.width,
      saved: window.__storage.minDistance
    };
  })()`);
  assert.deepEqual(clampLow, { num: "4", range: "4", ruler: "4px", saved: 4 }, "distance < 4 must clamp and echo 4");

  // Segmented controls & background toggle must save and sync live mini tab-bar preview
  const segState = await evalJs(`(() => {
    document.querySelector('input[name="linkedImageAction"][value="link"]').click();
    document.querySelector('input[name="newTabPosition"][value="after-current"]').click();
    document.getElementById('openInBackground').click();
    const browserEl = document.getElementById('previewBrowser');
    return {
      linkedImageAction: window.__storage.linkedImageAction,
      newTabPosition: window.__storage.newTabPosition,
      openInBackground: window.__storage.openInBackground,
      previewPosition: browserEl.dataset.position,
      previewMode: browserEl.dataset.mode,
      modeState: document.getElementById('previewModePill').dataset.state,
      tone: document.getElementById('saved').dataset.tone,
      visible: document.getElementById('saved').classList.contains('is-visible')
    };
  })()`);
  assert.deepEqual(segState, {
    linkedImageAction: "link",
    newTabPosition: "after-current",
    openInBackground: true,
    previewPosition: "after-current",
    previewMode: "bg",
    modeState: "bg",
    tone: "ok",
    visible: true
  }, "segmented controls and background switch must save and update live preview");

  // Turning dragImage OFF must dim and disable linkedImageAction only
  const imageOffCheck = await evalJs(`(() => {
    const imgCb = document.getElementById('dragImage');
    imgCb.checked = false;
    imgCb.dispatchEvent(new Event('change', { bubbles: true }));
    const row = document.querySelector('[data-image-dependent]');
    const state = {
      subDimmed: row.classList.contains('is-sub-disabled'),
      radiosDisabled: Array.from(row.querySelectorAll('input')).every(r => r.disabled),
      unrelatedDisabled: document.getElementById('openInBackground').disabled
    };
    imgCb.checked = true;
    imgCb.dispatchEvent(new Event('change', { bubbles: true }));
    return state;
  })()`);
  assert.deepEqual(imageOffCheck, { subDimmed: true, radiosDisabled: true, unrelatedDisabled: false }, "disabling dragImage must disable only linkedImageAction");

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
      tone: document.getElementById('saved').dataset.tone
    };
  })()`);
  assert.deepEqual(permDenied, { checked: false, saved: false, tone: "warn" }, "denied permission must revert and show warn pill");

  // Turning master switch OFF must disable dependent controls and pause preview without dimming status pill
  const disabledState = await evalJs(`(() => {
    const master = document.getElementById('dragEnabled');
    master.checked = false;
    master.dispatchEvent(new Event('change', { bubbles: true }));
    const deps = Array.from(document.querySelectorAll('[data-drag-dependent]'));
    const controls = deps.flatMap(g => Array.from(g.querySelectorAll('input')));
    return {
      allDimmed: deps.every(g => g.classList.contains('is-disabled')),
      allDisabled: controls.length > 0 && controls.every(c => c.disabled),
      previewPaused: document.getElementById('previewBrowser').classList.contains('is-paused'),
      pillInsideDisabled: Boolean(document.getElementById('saved').closest('.is-disabled'))
    };
  })()`);
  assert.deepEqual(disabledState, {
    allDimmed: true,
    allDisabled: true,
    previewPaused: true,
    pillInsideDisabled: false
  }, "disabling master switch must disable dependent controls and pause preview");

  await sleep(180);
  const disabledShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-zh-disabled.png"), Buffer.from(disabledShot.data, "base64"));

  // Reset defaults button must restore all controls, storage, and preview
  const resetState = await evalJs(`(async () => {
    document.getElementById('resetDefaults').click();
    await new Promise(r => setTimeout(r, 30));
    return {
      dragEnabled: document.getElementById('dragEnabled').checked,
      openInBackground: document.getElementById('openInBackground').checked,
      newTabPosition: document.querySelector('input[name="newTabPosition"]:checked').value,
      minDistance: document.getElementById('minDistance').value,
      previewPosition: document.getElementById('previewBrowser').dataset.position,
      previewMode: document.getElementById('previewBrowser').dataset.mode,
      previewPaused: document.getElementById('previewBrowser').classList.contains('is-paused'),
      saved: {
        dragEnabled: window.__storage.dragEnabled,
        newTabPosition: window.__storage.newTabPosition,
        minDistance: window.__storage.minDistance
      }
    };
  })()`);
  assert.deepEqual(resetState, {
    dragEnabled: true,
    openInBackground: false,
    newTabPosition: "end",
    minDistance: "8",
    previewPosition: "end",
    previewMode: "fg",
    previewPaused: false,
    saved: { dragEnabled: true, newTabPosition: "end", minDistance: 8 }
  }, "resetDefaults button must restore defaults cleanly");

  // 2. Dark zh_CN widescreen screenshot (with after-current + background + 16px)
  await openAndMeasure("zh_CN", "dark", 1120);
  await evalJs(`(() => {
    document.getElementById('openInBackground').click();
    document.querySelector('input[name="newTabPosition"][value="after-current"]').click();
    const n = document.getElementById('minDistance');
    n.value = '16';
    n.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(100);
  const darkShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-zh-dark.png"), Buffer.from(darkShot.data, "base64"));

  // 3. Light en_US widescreen screenshot (zero horizontal overflow)
  await openAndMeasure("en_US", "light", 1120);
  const enOverflow = await evalJs("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  assert.equal(enOverflow, false, "English desktop layout must not overflow horizontally");
  const enShot = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(previewDir, "options-en-light.png"), Buffer.from(enShot.data, "base64"));

  // 4. Narrow responsive layout check (480px)
  await openAndMeasure("zh_CN", "dark", 480);
  const narrowOverflow = await evalJs("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  assert.equal(narrowOverflow, false, "Narrow responsive layout must not overflow horizontally");

  console.log("UI browser regression PASS (previews saved to dist/ui-preview/)");
} finally {
  ws?.close();
  child.kill();
  server.close();
  await sleep(120);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
}
