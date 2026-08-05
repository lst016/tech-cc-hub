// tech-cc-hub 登录态助手 - service worker (MV3)
// 实时采集 cookies + localStorage，通过 native messaging 长连接推送给 tech-cc-hub。
// 触发源：tab 事件、cookies.onChanged、popup 手动抓取、宿主反向 pull.request。

const FIXED_DOMAINS = ["pocketcity.com", "ai.pocketcity.com", "sso.pocketcity.com", "feishu.cn", "larksuite.com", "larkoffice.com"];
// 特化：这些生态的 localStorage 海量（如飞书几十 KB），只抓 cookie 不抓 localStorage，
// 避免拉取超时。cookie 才是登录态核心。
const LS_SKIP_DOMAINS = ["feishu.cn", "larksuite.com", "larkoffice.com", "feishu-pre.cn", "larksuite-pre.com", "feishu-boe.net"];
const NATIVE_HOST = "com.techcchub.loginbridge";
const COLLECT_DELAY_MS = 400; // 合并同一域高频触发
const RECONNECT_MS = 3000;
const RECONNECT_ALARM_NAME = "tech-cc-hub-native-reconnect";
const RECONNECT_ALARM_MINUTES = 0.5;

let port = null;
let portRetryTimer = null;
const collectTimers = new Map(); // domain -> timeout
const offlineBuffer = new Map(); // domain -> 最近快照（断线补推）

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function normalizeDomain(input) {
  const s = (input || "").trim().toLowerCase().replace(/^https?:\/\//, "");
  return s.split("/")[0].split(":")[0].replace(/^\.+/, "");
}

function hostnameOf(url) {
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    return "";
  }
}

function domainMatches(cookieDomain, targetDomain) {
  const cd = (cookieDomain || "").toLowerCase().replace(/^\.+/, "");
  const td = targetDomain.toLowerCase().replace(/^\.+/, "");
  return cd === td || cd.endsWith("." + td) || td.endsWith("." + cd);
}

function buildCookieHeader(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

// 判断某域是否需要采集：固定域或用户在 popup 授权过的域
function shouldTrack(domain) {
  if (!domain) return false;
  return FIXED_DOMAINS.some((d) => domainMatches(domain, d)) || isAuthorized(domain);
}

function isAuthorized(domain) {
  return AUTHORIZED_DOMAINS.some((d) => domainMatches(domain, d));
}

// 运行时授权的额外域（popup 写入 chrome.storage.local）
let AUTHORIZED_DOMAINS = [];

async function loadAuthorizedDomains() {
  const { authorizedDomains = [] } = await chrome.storage.local.get("authorizedDomains");
  AUTHORIZED_DOMAINS = Array.isArray(authorizedDomains) ? authorizedDomains : [];
}

// ---------------------------------------------------------------------------
// 采集
// ---------------------------------------------------------------------------

async function collectCookies(domain) {
  // 精确按域读取（cookies API 支持 domain 过滤），避免每次全量读 + 内存过滤
  try {
    const byDomain = await chrome.cookies.getAll({ domain });
    if (byDomain.length) return byDomain.filter((c) => domainMatches(c.domain, domain));
  } catch {
    // 某些版本对 domain 参数校验更严，回退全量
  }
  const all = await chrome.cookies.getAll({});
  return all.filter((c) => domainMatches(c.domain, domain));
}

// 并发读取 localStorage：限制最大 tab 数与更快超时，避免批量拉取被慢 tab 拖垮
const LS_CONCURRENCY = 3;
const LS_TIMEOUT_MS = 800;
const LS_MAX_TABS = 3;

async function collectLocalStorage(domain) {
  const tabs = await chrome.tabs.query({});
  const matched = tabs.filter((t) => {
    try {
      return domainMatches(new URL(t.url).hostname, domain);
    } catch {
      return false;
    }
  }).slice(0, LS_MAX_TABS);
  const entries = [];
  let idx = 0;

  async function worker() {
    while (idx < matched.length) {
      const tab = matched[idx];
      idx += 1;
      try {
        const res = await withTimeout(
          chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: () => {
              const out = {};
              for (let i = 0; i < localStorage.length; i += 1) {
                const k = localStorage.key(i);
                out[k] = localStorage.getItem(k);
              }
              return out;
            },
          }),
          LS_TIMEOUT_MS
        );
        entries.push({ tabId: tab.id, url: tab.url, data: (res && res[0] && res[0].result) || {} });
      } catch (err) {
        entries.push({ tabId: tab.id, url: tab.url, error: String(err) });
      }
    }
  }

  const workers = Array.from({ length: Math.min(LS_CONCURRENCY, matched.length || 1) }, () => worker());
  await Promise.all(workers);
  return entries;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

async function collectDomain(domainInput, reason = "manual") {
  const domain = normalizeDomain(domainInput);
  if (!domain) return { error: "empty domain" };
  const cookies = await collectCookies(domain);
  // 特化：飞书等生态跳过 localStorage（海量数据导致超时），cookie 才是登录态核心
  const skipLs = LS_SKIP_DOMAINS.some((d) => domainMatches(domain, d));
  const localStorage = skipLs
    ? []
    : await withTimeout(collectLocalStorage(domain), 3000).catch(() => []);
  return {
    type: "login.snapshot",
    domain,
    reason,
    at: Date.now(),
    cookieHeader: buildCookieHeader(cookies),
    cookies,
    localStorage,
  };
}

async function collectAll() {
  const results = [];
  for (const d of FIXED_DOMAINS) {
    results.push(await collectDomain(d, "manual_all"));
  }
  return results;
}

async function collectTrackedDomains(reason) {
  const domains = [...new Set([...FIXED_DOMAINS, ...AUTHORIZED_DOMAINS])];
  for (const domain of domains) {
    const snapshot = await collectDomain(domain, reason);
    if (snapshot && !snapshot.error) pushSnapshot(snapshot);
  }
}

// 全抓：扫描所有有 cookie 的域，逐个抓完整登录态快照
async function collectAllDomains() {
  const domains = await scanDomains();
  const results = [];
  for (const d of domains) {
    const snap = await collectDomain(d.domain, "manual_all_domains");
    if (snap && !snap.error) results.push(snap);
  }
  return results;
}

async function scanDomains() {
  const all = await chrome.cookies.getAll({});
  const byDomain = new Map();
  for (const c of all) {
    const d = (c.domain || "").replace(/^\.+/, "").toLowerCase();
    if (!d) continue;
    const entry = byDomain.get(d) || { domain: d, count: 0, session: 0 };
    entry.count += 1;
    if (c.session) entry.session += 1;
    byDomain.set(d, entry);
  }
  return [...byDomain.values()].sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------------------
// Native Messaging
// ---------------------------------------------------------------------------

function connectNative() {
  if (port) return;
  try {
    port = chrome.runtime.connectNative(NATIVE_HOST);
    port.onMessage.addListener(handleHostMessage);
    port.onDisconnect.addListener(() => {
      port = null;
      scheduleReconnect();
    });
    port.postMessage({
      type: "hello",
      version: "0.1.3",
      fixedDomains: FIXED_DOMAINS,
      authorizedDomains: AUTHORIZED_DOMAINS,
    });
    flushOfflineBuffer();
  } catch {
    port = null;
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  void ensureReconnectAlarm();
  if (portRetryTimer) return;
  portRetryTimer = setTimeout(() => {
    portRetryTimer = null;
    connectNative();
  }, RECONNECT_MS);
}

async function ensureReconnectAlarm() {
  try {
    const alarm = await chrome.alarms.get(RECONNECT_ALARM_NAME);
    if (!alarm) {
      await chrome.alarms.create(RECONNECT_ALARM_NAME, {
        delayInMinutes: RECONNECT_ALARM_MINUTES,
        periodInMinutes: RECONNECT_ALARM_MINUTES,
      });
    }
  } catch {
    // The short retry timer remains available if the alarms API is unavailable.
  }
}

async function clearReconnectAlarm() {
  try {
    await chrome.alarms.clear(RECONNECT_ALARM_NAME);
  } catch {
    // A connected native port already keeps the service worker alive.
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== RECONNECT_ALARM_NAME || port) return;
  connectNative();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureReconnectAlarm();
  connectNative();
});

function handleHostMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "auth.ok") {
    void clearReconnectAlarm();
    void collectTrackedDomains("bridge_connected");
    return;
  }
  if (msg.type === "authorize.domain") {
    const domain = normalizeDomain(msg.domain);
    if (!domain) return;
    if (!isAuthorized(domain)) AUTHORIZED_DOMAINS.push(domain);
    void (async () => {
      await chrome.storage.local.set({ authorizedDomains: AUTHORIZED_DOMAINS });
      const snapshot = await collectDomain(domain, "authorized");
      if (snapshot && !snapshot.error) pushSnapshot(snapshot);
    })();
    return;
  }
  // 心跳：收到 ping 立即回 pong（保证 bridge 侧断连检测）
  if (msg.type === "ping") {
    if (port) port.postMessage({ type: "pong", seq: msg.seq });
    return;
  }
  if (msg.type === "pull.request") {
    const domains = Array.isArray(msg.domains) ? msg.domains : [];
    void (async () => {
      const results = [];
      for (const d of domains) {
        const snap = await collectDomain(d, "pull_request");
        if (snap && !snap.error) results.push(snap);
      }
      if (port) port.postMessage({ type: "pull.result", requestId: msg.requestId, domains: results });
    })();
  }
  if (msg.type === "list.domains") {
    void (async () => {
      const domains = await scanDomains();
      if (port) port.postMessage({ type: "list.result", requestId: msg.requestId, domains });
    })();
  }
}

function pushSnapshot(snapshot) {
  if (!port) {
    offlineBuffer.set(snapshot.domain, snapshot);
    return;
  }
  try {
    port.postMessage(snapshot);
  } catch {
    offlineBuffer.set(snapshot.domain, snapshot);
    port = null;
    scheduleReconnect();
  }
}

function flushOfflineBuffer() {
  if (!port || offlineBuffer.size === 0) return;
  const snaps = Array.from(offlineBuffer.values());
  offlineBuffer.clear();
  for (const s of snaps) {
    try {
      port.postMessage(s);
    } catch {
      offlineBuffer.set(s.domain, s);
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// 实时触发：合并同域高频事件，延迟采集一次
// ---------------------------------------------------------------------------

function scheduleCollect(domain, reason) {
  const key = normalizeDomain(domain);
  if (!key) return;
  if (collectTimers.has(key)) clearTimeout(collectTimers.get(key));
  collectTimers.set(
    key,
    setTimeout(() => {
      collectTimers.delete(key);
      void (async () => {
        const snap = await collectDomain(key, reason);
        if (snap && !snap.error) pushSnapshot(snap);
      })();
    }, COLLECT_DELAY_MS)
  );
}

function installRealtimeListeners() {
  // 打开 / 刷新 / 切换 tab
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (changeInfo.status === "complete" || (changeInfo.url && changeInfo.url !== tab.url)) {
      const host = hostnameOf(tab.url);
      if (shouldTrack(host)) scheduleCollect(host, "tab_updated");
    }
  });
  chrome.tabs.onActivated.addListener((info) => {
    void chrome.tabs.get(info.tabId).then((tab) => {
      const host = hostnameOf(tab.url);
      if (shouldTrack(host)) scheduleCollect(host, "tab_activated");
    }).catch(() => {});
  });
  chrome.tabs.onCreated.addListener((tab) => {
    const host = hostnameOf(tab.url);
    if (shouldTrack(host)) scheduleCollect(host, "tab_created");
  });

  // cookie 变更（登录/登出/过期/页面内改 cookie）→ 实时增量
  chrome.cookies.onChanged.addListener((info) => {
    const host = normalizeDomain(info?.cookie?.domain);
    if (shouldTrack(host)) scheduleCollect(host, "cookie_changed");
  });
}

// ---------------------------------------------------------------------------
// 消息路由（popup 调用）
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "collect.domain") {
    collectDomain(msg.domain, "manual")
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }
  if (msg?.type === "collect.all") {
    collectAll()
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }
  if (msg?.type === "collect.all-domains") {
    // 全抓数据量大，写入 blob URL 返回，由 popup 触发下载
    void collectAllDomains()
      .then((results) => {
        const payload = JSON.stringify(results, null, 2);
        sendResponse({ ok: true, count: results.length, size: payload.length, json: payload });
      })
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }
  if (msg?.type === "collect.domains") {
    scanDomains()
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }
  if (msg?.type === "authorize.domain") {
    void loadAuthorizedDomains();
    if (!isAuthorized(msg.domain)) {
      AUTHORIZED_DOMAINS.push(normalizeDomain(msg.domain));
      void chrome.storage.local.set({ authorizedDomains: AUTHORIZED_DOMAINS });
    }
    sendResponse({ ok: true, authorizedDomains: AUTHORIZED_DOMAINS });
    return true;
  }
  if (msg?.type === "get.status") {
    sendResponse({
      version: "0.1.3",
      extensionId: chrome.runtime.id,
      connected: Boolean(port),
      fixedDomains: FIXED_DOMAINS,
      authorizedDomains: AUTHORIZED_DOMAINS,
      buffered: offlineBuffer.size,
    });
    return true;
  }
  return false;
});

// 启动：加载授权域 + 建立长连接 + 挂实时监听
loadAuthorizedDomains().then(() => {
  void ensureReconnectAlarm();
  connectNative();
  installRealtimeListeners();
});
