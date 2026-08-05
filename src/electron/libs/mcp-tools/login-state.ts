import {
  createSdkMcpServer,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import { getLoginStateBridge } from "../login-bridge/login-bridge-accessor.js";
import { toTextToolResult } from "./tool-result.js";

export const LOGIN_STATE_TOOL_NAMES = [
  "login_get_session",
  "login_status",
  "login_pull",
  "login_authorize",
  "login_domain_state",
  "login_cookie_header",
  "login_list_domains",
  "login_wait_connected",
] as const;

const LOGIN_STATE_TOOLS_SERVER_NAME = "tech-cc-hub-login";
const LOGIN_STATE_MCP_SERVER_VERSION = "1.1.0";

const DOMAIN_SCHEMA = {
  domain: z.string().trim().min(1).describe("目标域名或完整 URL，例如 ai.pocketcity.com 或 https://ai.pocketcity.com/path"),
};

function normalizeDomainInput(input: string): string {
  const value = input.trim();
  try {
    if (/^https?:\/\//i.test(value)) return new URL(value).hostname.toLowerCase();
  } catch {
    // Fall through to hostname normalization for an actionable tool result.
  }
  return value.replace(/^https?:\/\//i, "").split("/")[0].split(":")[0].replace(/^\.+/, "").toLowerCase();
}

function bridgeOrError(action: string) {
  const bridge = getLoginStateBridge();
  if (!bridge) {
    return { error: `${action} 失败：LoginStateBridge 未初始化`, payload: null };
  }
  return { bridge, payload: null };
}

export function getLoginStateMcpServer() {
  const getSessionHandler = tool(
    "login_get_session",
    "USE THIS FIRST when the user asks to access a site using an account already logged in to Chrome. 一步完成：等待 Chrome 扩展连接、授权目标域、主动拉取现有 cookies/localStorage，并返回可供后续工具请求使用的登录态快照。不要要求用户手工复制 Cookie。",
    {
      ...DOMAIN_SCHEMA,
      timeoutMs: z.number().int().min(1000).max(60000).optional().describe("等待 Chrome 扩展连接的最长毫秒数，默认 15000"),
    },
    async (input) => {
      const bridge = getLoginStateBridge();
      const domain = normalizeDomainInput(input.domain);
      if (!bridge || !domain) {
        return toTextToolResult({
          action: "login_get_session",
          success: false,
          domain,
          error: bridge ? "无法从输入中解析目标域名" : "LoginStateBridge 未初始化",
        }, true);
      }

      const timeoutMs = input.timeoutMs ?? 15000;
      const deadline = Date.now() + timeoutMs;
      while (!bridge.getStatus().connected && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!bridge.getStatus().connected) {
        return toTextToolResult({
          action: "login_get_session",
          success: false,
          connected: false,
          domain,
          error: "Chrome 扩展未连接",
          nextAction: "确认 Chrome 已启动且 tech-cc-hub 扩展显示已连接，然后重试本工具。",
        }, true);
      }

      bridge.authorizeDomain(domain);
      const snapshots = await bridge.requestPull(domain);
      if (snapshots.length === 0) {
        return toTextToolResult({
          action: "login_get_session",
          success: false,
          connected: true,
          authorized: true,
          domain,
          snapshots: [],
          error: "扩展已连接，但该域没有返回登录态数据",
          nextAction: "确认 Chrome 中已登录该站点并至少打开过该域页面；随后重试本工具。",
        }, true);
      }
      return toTextToolResult({
        action: "login_get_session",
        success: true,
        connected: true,
        authorized: true,
        domain,
        snapshots,
        credentialSafety: "Cookie 仅用于后续工具调用，不得在回复中回显、记录或写入文件。",
      });
    },
  );

  const statusHandler = tool(
    "login_status",
    "查询浏览器会话桥（Chrome 登录态采集扩展）当前状态：是否已连接 Chrome 扩展、本地监听端口、固定域名、已授权域名，以及各域最近一次抓取结果摘要。Agent 在尝试拉取登录态前应先调用本工具确认扩展已连接。",
    {},
    async () => {
      const bridge = getLoginStateBridge();
      if (!bridge) {
        return toTextToolResult({ action: "login_status", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      const status = bridge.getStatus();
      return toTextToolResult({
        action: "login_status",
        success: true,
        connected: status.connected,
        listening: status.listening,
        port: status.port,
        fixedDomains: status.fixedDomains,
        authorizedDomains: status.authorizedDomains,
        states: status.states,
      });
    },
  );

  const pullHandler = tool(
    "login_pull",
    "从浏览器会话桥（Chrome 扩展）反向拉取指定域的最新登录态快照，包含 cookieHeader（可直接作为 HTTP Cookie 请求头使用）、结构化 cookies 数组（含 name/value/domain/path/secure/httpOnly/sameSite）和已打开 tab 的 localStorage。用于 Agent 需要以用户身份访问已登录站点（如波克 Boke SSO 生态）时获取会话凭据。",
    DOMAIN_SCHEMA,
    async (input) => {
      const domain = normalizeDomainInput(input.domain);
      const { bridge } = bridgeOrError("login_pull");
      if (!bridge) {
        return toTextToolResult({ action: "login_pull", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      if (!bridge.getStatus().connected) {
        return toTextToolResult({ action: "login_pull", success: false, error: "Chrome 扩展未连接，请确认扩展已安装并连接" }, true);
      }
      const domains = await bridge.requestPull(domain);
      return toTextToolResult({
        action: "login_pull",
        success: domains.length > 0,
        domain,
        snapshots: domains,
        ...domains.length === 0 ? { nextAction: "确认 Chrome 中已登录并打开过该域页面，或改用 login_get_session 自动授权后重试。" } : {},
      }, domains.length === 0);
    },
  );

  const authorizeHandler = tool(
    "login_authorize",
    "将某个域名加入浏览器会话桥的授权监听列表。授权后，扩展会对该域的 cookie 变更与 tab 活动实时采集并推送给 tech-cc-hub。适用于 Agent 发现需要访问的新站点时，把该域纳入持续会话继承。",
    DOMAIN_SCHEMA,
    async (input) => {
      const domain = normalizeDomainInput(input.domain);
      const bridge = getLoginStateBridge();
      if (!bridge) {
        return toTextToolResult({ action: "login_authorize", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      const authorized = bridge.authorizeDomain(domain);
      return toTextToolResult({
        action: "login_authorize",
        success: true,
        domain,
        authorizedDomains: authorized,
      });
    },
  );

  const domainStateHandler = tool(
    "login_domain_state",
    "查询某个域名在浏览器会话桥中最近一次抓取的状态摘要（是否有 cookie、cookie 数量、localStorage 条数、最近抓取时间）。不触发新的抓取，只读已有缓存。",
    DOMAIN_SCHEMA,
    async (input) => {
      const domain = normalizeDomainInput(input.domain);
      const bridge = getLoginStateBridge();
      if (!bridge) {
        return toTextToolResult({ action: "login_domain_state", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      const state = bridge.getDomainState(domain);
      return toTextToolResult({
        action: "login_domain_state",
        success: Boolean(state),
        domain,
        state: state ?? null,
      }, !state);
    },
  );

  const cookieHeaderHandler = tool(
    "login_cookie_header",
    "获取指定域最新一次抓取的 Cookie Header 字符串（形如 name1=value1; name2=value2），可直接用作 HTTP 请求的 Cookie 请求头调用已登录站点的 API。数据来自会话桥缓存，若该域尚未抓取则返回空并提示先调用 login_pull。",
    DOMAIN_SCHEMA,
    async (input) => {
      const domain = normalizeDomainInput(input.domain);
      const bridge = getLoginStateBridge();
      if (!bridge) {
        return toTextToolResult({ action: "login_cookie_header", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      const state = bridge.getDomainState(domain);
      if (!state || !state.cookieHeader) {
        return toTextToolResult({ action: "login_cookie_header", success: false, domain, cookieHeader: "", note: "该域尚无登录态缓存，请先调用 login_get_session 或 login_pull 拉取" }, true);
      }
      return toTextToolResult({
        action: "login_cookie_header",
        success: true,
        domain,
        cookieHeader: state.cookieHeader,
        cookieCount: state.cookieCount,
      });
    },
  );

  const waitConnectedHandler = tool(
    "login_wait_connected",
    "等待浏览器会话桥连接到 Chrome 扩展。当扩展刚安装/Chrome 刚启动时，扩展会自动连接；本工具最多等待指定时长（默认 20 秒），轮询连接状态直到就绪。Agent 在首次拉取登录态前可调用本工具确保链路可用。",
    {
      timeoutMs: z.number().int().min(1000).max(60000).optional().describe("最长等待毫秒数，默认 20000"),
    },
    async (input) => {
      const bridge = getLoginStateBridge();
      if (!bridge) {
        return toTextToolResult({ action: "login_wait_connected", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      const timeoutMs = input.timeoutMs ?? 20000;
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (bridge.getStatus().connected) {
          return toTextToolResult({ action: "login_wait_connected", success: true, connected: true, waitedMs: timeoutMs - (deadline - Date.now()) });
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return toTextToolResult({ action: "login_wait_connected", success: false, connected: false, waitedMs: timeoutMs }, true);
    },
  );

  const listDomainsHandler = tool(
    "login_list_domains",
    "列出当前 Chrome 中所有有 cookie 的域名（含各域 cookie 数 / session cookie 数）。Agent 可用它枚举可访问的已登录站点，再对任意域调用 login_pull 拉取登录态，不限于固定域。",
    {},
    async () => {
      const bridge = getLoginStateBridge();
      if (!bridge) {
        return toTextToolResult({ action: "login_list_domains", success: false, error: "LoginStateBridge 未初始化" }, true);
      }
      if (!bridge.getStatus().connected) {
        return toTextToolResult({ action: "login_list_domains", success: false, error: "Chrome 扩展未连接" }, true);
      }
      const domains = await bridge.listDomains();
      return toTextToolResult({
        action: "login_list_domains",
        success: true,
        count: domains.length,
        domains,
      }, domains.length === 0);
    },
  );

  return createSdkMcpServer({
    name: LOGIN_STATE_TOOLS_SERVER_NAME,
    version: LOGIN_STATE_MCP_SERVER_VERSION,
    tools: [
      getSessionHandler,
      statusHandler,
      pullHandler,
      authorizeHandler,
      domainStateHandler,
      cookieHeaderHandler,
      listDomainsHandler,
      waitConnectedHandler,
    ],
  });
}
