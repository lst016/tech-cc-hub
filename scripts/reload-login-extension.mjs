#!/usr/bin/env node
// 一键重载 tech-cc-hub Chrome 扩展（通过 CDP）
//
// 前置：Chrome 必须以 --remote-debugging-port=9222 启动（见 README 说明）。
// 用法：node scripts/reload-login-extension.mjs [port]
//
// 原理：CDP 列出所有 target，找到扩展的 service worker（url 含扩展 ID），
// 连接后执行 chrome.runtime.reload()，触发扩展后台重载（等价手动点刷新）。

const EXTENSION_ID = "dklbacnjedjnefologlkbbppaggodjmi";
const DEFAULT_PORT = Number.parseInt(process.argv[2] ?? "9222", 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json();
}

async function findServiceWorker(port) {
  const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`);
  // 匹配 tech-cc-hub 扩展的 service worker：
  // 1) 优先按扩展 ID 匹配（默认 profile 安装时 ID 由 key 派生）
  // 2) 回退按 url 含 service-worker.js 或 background.js 匹配（--load-extension 时 ID 由路径派生）
  return targets.find(
    (t) =>
      t.type === "service_worker" &&
      (t.url.includes(EXTENSION_ID) ||
        /chrome-extension:\/\/[a-p]{32}\/(service-worker|background)\.js/.test(t.url))
  );
}

async function reloadExtension(port) {
  console.log(`[reload-extension] 连接 CDP @ 127.0.0.1:${port}`);
  let worker = await findServiceWorker(port);
  if (!worker) {
    // service worker 可能休眠，先访问扩展页面或等待其被唤醒
    console.log("[reload-extension] 未找到扩展 service worker，等待其唤醒…");
    for (let i = 0; i < 6; i += 1) {
      await sleep(1000);
      worker = await findServiceWorker(port);
      if (worker) break;
    }
  }
  if (!worker) {
    throw new Error(
      `未找到扩展 service worker（ID=${EXTENSION_ID}）。请确认：
1. Chrome 已带 --remote-debugging-port=${port} 启动
2. 扩展已安装且未被移除`
    );
  }

  const ws = new WebSocket(worker.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = (e) => reject(new Error(`WebSocket 连接失败: ${e.message ?? "unknown"}`));
  });

  // chrome.runtime.reload() 会销毁当前 service worker 并重载，不返回响应。
  // 发出即视为触发成功；WebSocket 断开属预期。
  const fired = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), 500);
    ws.onclose = () => resolve(true);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === 1) {
        clearTimeout(timer);
        resolve(true);
      }
    };
    ws.send(JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression: "chrome.runtime.reload(); 'reloading'", returnByValue: true },
    }));
  });

  try { ws.close(); } catch { /* ignore */ }
  if (!fired) throw new Error("reload 未触发");
  console.log("[reload-extension] ✅ 扩展已触发重载");
  return true;
}

reloadExtension(DEFAULT_PORT)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`[reload-extension] ❌ ${err.message}`);
    process.exit(1);
  });
