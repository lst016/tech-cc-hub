// src/electron/libs/woo/woo-auth-accessor.ts
// -----------------------------------------------------------------------------
// WOO 登录凭据的进程级访问点。main.ts 创建 WooAuthManager 后注入 provider，
// runner（组装 MCP servers 时）读取当前凭据，把 token 注入 woo-authed 外部 MCP
// 的 SSE/HTTP 请求 header。token 全程不进大模型上下文。
// -----------------------------------------------------------------------------
// 设计原因：runner 与 WooAuthManager 之间不能直接互相 import（main.ts 单例 vs
// runner 模块作用域），用 accessor 解耦：main 注入，runner 读取。
// -----------------------------------------------------------------------------

import type { WooAuthCredentials, WooAuthChangeListener } from "./woo-auth-manager.js";

/** 注入到 woo-authed MCP 请求的 header 名。teambtion-task 侧 WooAuthContext 读同两名。 */
export const WOO_AUTH_HEADER_UNIVERSAL_USER_ID = "X-Woo-Universal-User-Id";
export const WOO_AUTH_HEADER_ACCESS_TOKEN = "X-Woo-Access-Token";

type CredentialsProvider = () => WooAuthCredentials | null;
type ListenerRegistrar = (listener: WooAuthChangeListener) => () => void;

let activeProvider: CredentialsProvider | null = null;
let activeListenerRegistrar: ListenerRegistrar | null = null;

/**
 * 注册 WOO 凭据 provider 与监听器注册器。由 main.ts 在创建 WooAuthManager 后调用。
 * 注入前 getWooAuthCredentials() 返回 null（未登录态），woo-authed MCP 不注入 header。
 */
export function configureWooAuthAccess(
  provider: CredentialsProvider,
  registerListener: ListenerRegistrar,
): void {
  activeProvider = provider;
  activeListenerRegistrar = registerListener;
}

/** 读取当前 WOO 凭据。未配置 provider 或未登录返回 null。不触发网络请求。 */
export function getWooAuthCredentials(): WooAuthCredentials | null {
  return activeProvider ? activeProvider() : null;
}

/**
 * 订阅凭据变化（登录/登出/刷新）。token 版本号变化时 runner 据此重建 woo-authed 连接。
 * 未配置 registrar 时返回 no-op。
 */
export function onWooAuthCredentialsChanged(listener: WooAuthChangeListener): () => void {
  return activeListenerRegistrar ? activeListenerRegistrar(listener) : () => {};
}

/**
 * 给一个 SSE/HTTP MCP server 的 headers 注入当前 WOO 凭据。
 * server 不在白名单内或未登录则原样返回 headers。
 * headers 中的 token 不进任何 @ToolParam、不进大模型上下文。
 */
export function injectWooAuthHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  const credentials = getWooAuthCredentials();
  if (!credentials) return headers ?? {};
  return {
    ...(headers ?? {}),
    [WOO_AUTH_HEADER_UNIVERSAL_USER_ID]: credentials.universalUserId,
    [WOO_AUTH_HEADER_ACCESS_TOKEN]: credentials.accessToken,
  };
}
