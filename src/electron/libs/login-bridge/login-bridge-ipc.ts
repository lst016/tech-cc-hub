import { ipcMainHandle } from "../../util.js";
import type { LoginStateBridge, LoginBridgeStatus } from "./login-bridge.js";
import { registerNativeHost, type RegisterNativeHostResult } from "./login-bridge-register.js";

export function registerLoginBridgeIpc(bridge: LoginStateBridge, options?: { hostScriptPath?: string }): void {
  ipcMainHandle("login-bridge:status", () => bridge.getStatus());
  ipcMainHandle("login-bridge:get-domain", (_event, domain: unknown) => {
    const d = typeof domain === "string" ? domain.trim() : "";
    return d ? (bridge.getDomainState(d) ?? null) : null;
  });
  ipcMainHandle("login-bridge:authorize", (_event, domain: unknown) => {
    const d = typeof domain === "string" ? domain.trim() : "";
    return { ok: Boolean(d), authorizedDomains: d ? bridge.authorizeDomain(d) : [] };
  });
  ipcMainHandle("login-bridge:pull", async (_event, domain: unknown) => {
    const d = typeof domain === "string" ? domain.trim() : "";
    if (!d) return { ok: false, domains: [], error: "empty domain" };
    const domains = await bridge.requestPull(d);
    return { ok: domains.length > 0, domains, error: domains.length ? undefined : "extension not connected or no data" };
  });
  ipcMainHandle("login-bridge:register-host", async () => {
    const hostScriptPath = options?.hostScriptPath;
    if (!hostScriptPath) {
      return { ok: false, platform: process.platform, hostName: "com.techcchub.loginbridge", error: "host script path not configured" } satisfies RegisterNativeHostResult;
    }
    return await registerNativeHost(hostScriptPath);
  });
}

export type { LoginBridgeStatus, RegisterNativeHostResult };
