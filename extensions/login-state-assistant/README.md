# tech-cc-hub（Chrome 扩展）

MV3 Chrome 扩展，采集用户 Chrome 登录态（cookies + localStorage），通过 native messaging
实时推送给 tech-cc-hub 桌面端，供 Agent 以用户身份访问已登录站点。

## 架构

```
Chrome 扩展 (tech-cc-hub)
  ├─ service-worker.js  采集 + 实时监听 + native messaging 长连接
  ├─ bridge/            native messaging host（stdio ↔ Electron TCP 桥）
  └─ popup.html         极简状态页（连接/ID/固定域），无操作按钮

Electron LoginStateBridge
  ├─ 校验域名白名单 + cookie 注入 BrowserView session
  └─ 暴露 Agent MCP tool（tech-cc-hub-login server）
```

## 固定域名

`service-worker.js` 顶部 `FIXED_DOMAINS`（当前：波克 SSO 生态 + 飞书生态）：
`pocketcity.com / ai.pocketcity.com / sso.pocketcity.com / feishu.cn / larksuite.com / larkoffice.com`

`login_pull` 可拉取**任意域名**（不限固定域）；固定域是默认实时监听列表。

## 加载方式

1. `chrome://extensions` → 右上角开「开发者模式」
2. 「加载已解压的扩展程序」→ 选择本目录
3. 扩展自动连接 Electron（无需手动操作）

## Agent 工具（tech-cc-hub-login MCP server）

| Tool | 作用 |
|---|---|
| `login_status` | 连接状态、固定域、已授权域、各域抓取摘要 |
| `login_pull` | 拉取任意域登录态快照（cookieHeader + cookies + localStorage）|
| `login_list_domains` | 枚举 Chrome 所有有 cookie 的域（含 cookie 数 / session 数）|
| `login_authorize` | 将域名加入授权监听列表 |
| `login_cookie_header` | 取指定域 Cookie Header 串（Agent 调 API 用）|
| `login_domain_state` | 查某域最近抓取状态 |
| `login_wait_connected` | 等待扩展连接就绪 |

## 开发期：一键重载扩展（方案 B）

改扩展代码后无需手动点刷新，用 CDP 自动重载：

```bash
# 1. 以远程调试模式重启 Chrome（关闭现有 Chrome，保留默认 profile）
node scripts/restart-chrome-debug.mjs

# 2. 改完扩展代码后，一键重载扩展后台
node scripts/reload-login-extension.mjs
```

前置：Chrome 已带 `--remote-debugging-port=9222` 启动（重启脚本自动带）。

## 数据格式（每域）

```json
{
  "domain": "ai.pocketcity.com",
  "reason": "pull_request",
  "cookieHeader": "SESSION=…; loginType=05; XSRF-TOKEN=…; boke-sso-session=…",
  "cookies": [
    { "name": "boke-sso-session", "value": "…", "domain": ".pocketcity.com",
      "path": "/", "secure": true, "httpOnly": true, "sameSite": "no_restriction",
      "session": true }
  ],
  "localStorage": [
    { "tabId": 123, "url": "https://ai.pocketcity.com/", "data": { "user": "…" } }
  ]
}
```
