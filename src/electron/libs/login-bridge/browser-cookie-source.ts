// BrowserView cookie 同步的通用登录态源。
//
// 统一从 LoginStateBridge 取"该域最新登录态"用于注入 BrowserView session。
// bridge 无该域数据时返回 null，调用方再决定是否 fallback 到其它源（如旧 Chrome DB 直读）。
//
// 通用可扩展点：
//  - 新登录态源只需实现"domain -> LoginBridgeCookie[]"，在 getLoginBridgeCookiesForDomain 里加分支。
//  - 各域配置（固定域/授权域）由 LoginStateBridge 统一管理。

import { getLoginStateBridge } from "./login-bridge-accessor.js";
import type { LoginBridgeCookie } from "./login-bridge.js";

export type LoginBridgeCookiesLookup = {
  source: "bridge";
  cookies: LoginBridgeCookie[];
};

function extractCookiesFromSnapshots(domains: unknown[]): LoginBridgeCookie[] {
  const first = domains?.[0] as { cookies?: LoginBridgeCookie[] } | undefined;
  return Array.isArray(first?.cookies) ? first.cookies : [];
}

/**
 * 取指定域最新登录态 cookies 用于 BrowserView 注入。
 * - 优先读 bridge 缓存（扩展自动推送填充）；缓存有数据直接返回。
 * - 缓存为空但扩展已连接时，主动 pull 一次（扩展实时采集）并返回。
 * - bridge 未初始化 / 扩展未连接 / 拉取不到 → 返回 null（调用方 fallback）。
 */
export async function getLoginBridgeCookiesForDomain(domain: string): Promise<LoginBridgeCookiesLookup | null> {
  const bridge = getLoginStateBridge();
  if (!bridge) return null;

  // 1. 读缓存（扩展自动推送的 login.snapshot 已填充）
  const cached = bridge.getDomainCookies(domain);
  if (cached.length > 0) {
    return { source: "bridge", cookies: cached };
  }

  // 2. 缓存空但扩展在线 → 主动 pull 一次
  if (bridge.getStatus().connected) {
    const snapshots = await bridge.requestPull(domain);
    const cookies = extractCookiesFromSnapshots(snapshots);
    if (cookies.length > 0) {
      return { source: "bridge", cookies };
    }
  }

  return null;
}

/** 该域是否已在 LoginStateBridge 的固定域或授权域白名单内（决定是否可注入）。 */
export function isLoginBridgeManagedDomain(domain: string): boolean {
  const bridge = getLoginStateBridge();
  if (!bridge) return false;
  const status = bridge.getStatus();
  return status.fixedDomains.some((d) => matchesDomain(domain, d))
    || status.authorizedDomains.some((d) => matchesDomain(domain, d));
}

function matchesDomain(domain: string, target: string): boolean {
  const d = domain.toLowerCase().replace(/^\.+/, "");
  const t = target.toLowerCase().replace(/^\.+/, "");
  return d === t || d.endsWith("." + t) || t.endsWith("." + d);
}
