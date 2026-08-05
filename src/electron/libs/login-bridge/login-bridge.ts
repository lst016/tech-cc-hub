import { createServer, type Socket, type Server } from "net";
import { randomBytes, randomUUID } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { session } from "electron";
import { BROWSER_WORKBENCH_PARTITION } from "../browser-workbench/browser-workbench-session.js";

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type LoginBridgeMessage =
  | { type: "auth"; token: string }
  | { type: "hello"; version?: string; fixedDomains?: string[]; authorizedDomains?: string[] }
  | { type: "ping"; seq?: number }
  | { type: "pong"; seq?: number }
  | { type: "login.snapshot"; domain: string; reason?: string; at?: number; cookieHeader?: string; cookies?: LoginBridgeCookie[]; localStorage?: Array<{ tabId?: number; url?: string; data?: Record<string, string>; error?: string }> }
  | { type: "pull.request"; requestId?: string; domains?: string[] }
  | { type: "pull.result"; requestId?: string; domains?: unknown[]; error?: string }
  | { type: "list.domains"; requestId?: string }
  | { type: "list.result"; requestId?: string; domains?: Array<{ domain: string; count: number; session: number }> }
  | { type: "authorize.domain"; domain: string };

export type LoginBridgeCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
  expirationDate?: number;
};

export type LoginBridgeDomainState = {
  domain: string;
  at?: number;
  reason?: string;
  cookieHeader: string;
  cookieCount: number;
  localStorageEntries: number;
  lastError?: string;
};

export type LoginBridgeStatus = {
  listening: boolean;
  port?: number;
  connected: boolean;
  fixedDomains: string[];
  authorizedDomains: string[];
  states: LoginBridgeDomainState[];
};

export type LoginBridgeOptions = {
  /** 固定必抓域名 */
  fixedDomains?: string[];
  /** bridge-location.json 写入目录（host 脚本读取位置） */
  locationDir: string;
};

const DEFAULT_FIXED_DOMAINS = ["pocketcity.com", "ai.pocketcity.com", "sso.pocketcity.com", "feishu.cn", "larksuite.com", "larkoffice.com"];

function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/^\.+/, "");
}

function domainMatches(cookieDomain: string, targetDomain: string): boolean {
  const cd = normalizeDomain(cookieDomain);
  const td = normalizeDomain(targetDomain);
  return cd === td || cd.endsWith("." + td) || td.endsWith("." + cd);
}

function isLocalhostOrLoopback(domain: string): boolean {
  return domain === "localhost" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(domain);
}

// ---------------------------------------------------------------------------
// LoginStateBridge
// ---------------------------------------------------------------------------

export class LoginStateBridge {
  private server: Server | null = null;
  private token = randomBytes(32).toString("base64url");
  /** 扩展 host 建立的连接（唯一） */
  private extensionSocket: Socket | null = null;
  /** 主进程 / 查询客户端连接 */
  private readonly querySockets = new Set<Socket>();
  private connected = false;
  private port: number | undefined;
  private readonly fixedDomains: string[];
  private readonly authorizedDomains = new Set<string>();
  private readonly states = new Map<string, LoginBridgeDomainState>();
  /** 每域最近一次快照的结构化 cookies（供 BrowserView 注入复用） */
  private readonly domainCookies = new Map<string, LoginBridgeCookie[]>();
  private readonly listeners = new Set<(state: LoginBridgeStatus) => void>();
  private readonly pullWaiters = new Map<string, (result: unknown[]) => void>();
  private readonly listWaiters = new Map<string, (result: Array<{ domain: string; count: number; session: number }>) => void>();
  /** 心跳：最近一次收到扩展 pong 的时间（ms epoch） */
  private lastPongAt = 0;
  /** 心跳定时器 */
  private heartbeatTimer: NodeJS.Timeout | null = null;
  /** 待确认的 ping seq */
  private pendingPingSeq: number | null = null;
  /** 心跳间隔 ms */
  private readonly HEARTBEAT_INTERVAL_MS = 10000;
  /** pong 等待超时 ms */
  private readonly HEARTBEAT_TIMEOUT_MS = 4000;

  constructor(private readonly options: LoginBridgeOptions) {
    this.fixedDomains = (options.fixedDomains?.length ? options.fixedDomains : DEFAULT_FIXED_DOMAINS)
      .map(normalizeDomain)
      .filter(Boolean);
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => this.handleSocket(socket));
      this.server = server;
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        this.port = typeof address === "object" && address ? address.port : undefined;
        if (!this.port) {
          reject(new Error("LoginStateBridge failed to bind local port"));
          return;
        }
        this.writeLocationFile();
        resolve();
        this.emit();
      });
    });
  }

  private writeLocationFile(): void {
    const dir = this.options.locationDir;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "bridge-location.json"),
        JSON.stringify({ port: this.port, token: this.token }),
        { mode: 0o600 },
      );
    } catch (err) {
      console.error("[login-bridge] failed to write bridge-location.json:", err);
    }
  }

  private handleSocket(socket: Socket): void {
    let buffer = Buffer.alloc(0);
    let authed = false;
    let role: "pending" | "extension" | "query" = "pending";
    let lines: string[] = [];

    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      let idx: number;
      while ((idx = buffer.indexOf(0x0a)) !== -1) {
        const line = buffer.subarray(0, idx).toString("utf8");
        buffer = buffer.subarray(idx + 1);
        if (line) lines.push(line);
      }
      if (!lines.length) return;
      const pending = lines;
      lines = [];
      for (const line of pending) {
        let msg: LoginBridgeMessage | null = null;
        try {
          msg = JSON.parse(line) as LoginBridgeMessage;
        } catch {
          this.send(socket, { type: "push.result", ok: false, error: "invalid json" });
          continue;
        }
        if (!authed) {
          if (msg?.type === "auth" && msg.token === this.token) {
            authed = true;
            this.send(socket, { type: "auth.ok" });
            // 角色在收到 hello 时判定为扩展 host；否则先当作查询客户端
            if (role === "pending") role = "query";
          } else {
            this.send(socket, { type: "auth.error", error: "invalid token" });
            socket.end();
          }
          continue;
        }
        // hello 标记为扩展 host 连接
        if (msg?.type === "hello") {
          for (const domain of msg.authorizedDomains ?? []) {
            const normalized = normalizeDomain(domain);
            if (normalized && !isLocalhostOrLoopback(normalized)) {
              this.authorizedDomains.add(normalized);
            }
          }
          role = "extension";
          this.registerExtensionSocket(socket);
          continue;
        }
        if (role === "extension") {
          void this.handleExtensionMessage(msg, socket);
        } else {
          void this.handleQueryMessage(msg, socket);
        }
      }
    };

    socket.on("data", onData);
    socket.on("error", () => this.handleDisconnect(socket));
    socket.on("close", () => this.handleDisconnect(socket));
  }

  private registerExtensionSocket(socket: Socket): void {
    // 替换旧的扩展连接
    if (this.extensionSocket && this.extensionSocket !== socket) {
      try { this.extensionSocket.destroy(); } catch { /* ignore */ }
    }
    this.extensionSocket = socket;
    this.connected = true;
    this.lastPongAt = Date.now();
    this.startHeartbeat();
    console.info("[login-bridge] extension connected");
    this.emit();
  }

  private handleDisconnect(socket: Socket): void {
    if (this.extensionSocket === socket) {
      this.extensionSocket = null;
      this.connected = false;
      this.stopHeartbeat();
      console.info("[login-bridge] extension disconnected");
      this.emit();
    }
    this.querySockets.delete(socket);
  }

  // -------------------------------------------------------------------------
  // 心跳：定期 ping 扩展，pong 超时则判定僵尸连接并清理
  // -------------------------------------------------------------------------

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastPongAt = Date.now();
    this.heartbeatTimer = setInterval(() => {
      if (!this.extensionSocket || !this.connected) {
        this.stopHeartbeat();
        return;
      }
      // 若 pendingPingSeq 存在说明上一次 ping 未收到 pong
      if (this.pendingPingSeq !== null) {
        const elapsed = Date.now() - this.lastPongAt;
        if (elapsed > this.HEARTBEAT_TIMEOUT_MS) {
          console.warn("[login-bridge] extension heartbeat timeout, dropping zombie socket");
          this.dropExtensionSocket();
          return;
        }
      }
      const seq = Date.now();
      this.pendingPingSeq = seq;
      const ok = this.send(this.extensionSocket, { type: "ping", seq });
      if (!ok) {
        console.warn("[login-bridge] extension write failed, dropping zombie socket");
        this.dropExtensionSocket();
      }
    }, this.HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.pendingPingSeq = null;
  }

  private dropExtensionSocket(): void {
    const sock = this.extensionSocket;
    this.extensionSocket = null;
    this.connected = false;
    this.stopHeartbeat();
    if (sock) {
      try { sock.destroy(); } catch { /* ignore */ }
    }
    console.info("[login-bridge] extension socket dropped (zombie)");
    this.emit();
  }

  private async handleExtensionMessage(msg: LoginBridgeMessage, socket: Socket): Promise<void> {
    if (msg.type === "login.snapshot") {
      await this.handleSnapshot(msg, socket);
      return;
    }
    if (msg.type === "pull.result") {
      this.resolvePull(msg.requestId, msg.domains);
      return;
    }
    if (msg.type === "list.result") {
      this.resolveList(msg.requestId, msg.domains);
      return;
    }
    if (msg.type === "pong") {
      // 收到 pong，确认扩展存活
      this.lastPongAt = Date.now();
      if (this.pendingPingSeq !== null && msg.seq === this.pendingPingSeq) {
        this.pendingPingSeq = null;
      }
      return;
    }
  }

  private async handleQueryMessage(msg: LoginBridgeMessage, socket: Socket): Promise<void> {
    // 查询客户端可发起反向拉取，bridge 转发给扩展 host
    if (msg.type === "pull.request") {
      const requestId = msg.requestId ?? randomUUID();
      const timer = setTimeout(() => {
        if (this.pullWaiters.has(requestId)) {
          this.pullWaiters.delete(requestId);
          this.send(socket, { type: "pull.result", requestId, error: "extension response timeout" });
        }
      }, 10000);
      this.pullWaiters.set(requestId, (result) => {
        clearTimeout(timer);
        this.send(socket, { type: "pull.result", requestId, domains: result });
      });
      if (!this.extensionSocket || !this.connected || this.extensionSocket.destroyed) {
        clearTimeout(timer);
        this.pullWaiters.delete(requestId);
        this.send(socket, { type: "pull.result", requestId, error: "extension not connected" });
        return;
      }
      this.send(this.extensionSocket, { type: "pull.request", requestId, domains: msg.domains ?? [] });
      return;
    }
    // 查询客户端可请求列出所有有 cookie 的域
    if (msg.type === "list.domains") {
      const requestId = msg.requestId ?? randomUUID();
      const timer = setTimeout(() => {
        if (this.listWaiters.has(requestId)) {
          this.listWaiters.delete(requestId);
          this.send(socket, { type: "list.result", requestId, error: "extension response timeout" });
        }
      }, 10000);
      this.listWaiters.set(requestId, (result) => {
        clearTimeout(timer);
        this.send(socket, { type: "list.result", requestId, domains: result });
      });
      if (!this.extensionSocket || !this.connected || this.extensionSocket.destroyed) {
        clearTimeout(timer);
        this.listWaiters.delete(requestId);
        this.send(socket, { type: "list.result", requestId, error: "extension not connected" });
        return;
      }
      this.send(this.extensionSocket, { type: "list.domains", requestId });
      return;
    }
    this.send(socket, { type: "push.result", ok: false, error: `unknown query type: ${(msg as { type?: string })?.type}` });
  }

  private resolvePull(requestId: string | undefined, domains: unknown[] | undefined): void {
    if (!requestId) return;
    const waiter = this.pullWaiters.get(requestId);
    if (!waiter) return;
    this.pullWaiters.delete(requestId);
    waiter(domains ?? []);
  }

  private resolveList(requestId: string | undefined, domains: Array<{ domain: string; count: number; session: number }> | undefined): void {
    if (!requestId) return;
    const waiter = this.listWaiters.get(requestId);
    if (!waiter) return;
    this.listWaiters.delete(requestId);
    waiter(domains ?? []);
  }

  private async handleSnapshot(msg: Extract<LoginBridgeMessage, { type: "login.snapshot" }>, socket: Socket): Promise<void> {
    const domain = normalizeDomain(msg.domain ?? "");
    if (!domain) {
      this.send(socket, { type: "push.result", ok: false, domain: msg.domain, rejected: ["empty domain"] });
      return;
    }
    if (!this.isAllowedDomain(domain)) {
      this.send(socket, { type: "push.result", ok: false, domain: msg.domain, rejected: [`domain not allowed: ${domain}`] });
      return;
    }

    const cookies = Array.isArray(msg.cookies) ? msg.cookies : [];
    const rejected: string[] = [];
    let imported = 0;

    for (const cookie of cookies) {
      const validation = this.validateCookie(cookie, domain);
      if (!validation.ok) {
        rejected.push(validation.reason ?? "invalid cookie");
        continue;
      }
      const ok = await this.importCookie(cookie);
      if (ok) imported += 1;
      else rejected.push(`import failed: ${cookie.name}`);
    }

    const localStorageEntries = Array.isArray(msg.localStorage) ? msg.localStorage.length : 0;
    this.states.set(domain, {
      domain,
      at: typeof msg.at === "number" ? msg.at : Date.now(),
      reason: msg.reason,
      cookieHeader: msg.cookieHeader ?? "",
      cookieCount: imported,
      localStorageEntries,
    });
    // 存结构化 cookies（仅通过校验的），供 BrowserView 注入复用
    this.domainCookies.set(domain, cookies.filter((c) => this.validateCookie(c, domain).ok));
    this.emit();

    this.send(socket, {
      type: "push.result",
      ok: rejected.length === 0,
      domain: msg.domain,
      imported,
      rejected,
    });
  }

  private isAllowedDomain(domain: string): boolean {
    if (isLocalhostOrLoopback(domain)) return true;
    for (const d of this.fixedDomains) {
      if (domainMatches(domain, d)) return true;
    }
    for (const d of this.authorizedDomains) {
      if (domainMatches(domain, d)) return true;
    }
    return false;
  }

  private validateCookie(cookie: LoginBridgeCookie, targetDomain: string): { ok: boolean; reason?: string } {
    if (!cookie || typeof cookie.name !== "string" || typeof cookie.value !== "string") {
      return { ok: false, reason: "malformed cookie" };
    }
    if (cookie.name.length === 0 || cookie.value.length > 8192 || cookie.name.length > 1024) {
      return { ok: false, reason: `cookie size exceeded: ${cookie.name}` };
    }
    if (!domainMatches(cookie.domain ?? "", targetDomain)) {
      return { ok: false, reason: `domain mismatch: ${cookie.domain} vs ${targetDomain}` };
    }
    const url = buildCookieUrl(cookie.domain ?? targetDomain, cookie.path ?? "/", cookie.secure === true);
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, reason: `unsupported scheme: ${url}` };
      }
    } catch {
      return { ok: false, reason: `invalid cookie url: ${url}` };
    }
    return { ok: true };
  }

  private async importCookie(cookie: LoginBridgeCookie): Promise<boolean> {
    try {
      const target = session.fromPartition(BROWSER_WORKBENCH_PARTITION);
      const url = buildCookieUrl(cookie.domain, cookie.path ?? "/", cookie.secure === true);
      await target.cookies.set({
        url,
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path ?? "/",
        secure: cookie.secure === true,
        httpOnly: cookie.httpOnly === true,
        expirationDate: cookie.expirationDate,
        sameSite: cookie.sameSite,
      });
      return true;
    } catch (err) {
      console.error(`[login-bridge] import cookie failed for ${cookie.name}:`, err);
      return false;
    }
  }

  private send(socket: Socket, payload: unknown): boolean {
    if (!socket || socket.destroyed || !socket.writable) return false;
    try {
      socket.write(JSON.stringify(payload) + "\n");
      return true;
    } catch {
      return false;
    }
  }

  // 向宿主（host 进程 → 扩展）反向拉取某域登录态
  requestPull(domain: string): Promise<unknown[]> {
    return new Promise((resolve) => {
      if (!this.extensionSocket || !this.connected) {
        resolve([]);
        return;
      }
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        this.pullWaiters.delete(requestId);
        resolve([]);
      }, 15000);
      this.pullWaiters.set(requestId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      this.send(this.extensionSocket, { type: "pull.request", requestId, domains: [domain] });
    });
  }

  // 向宿主（host 进程 → 扩展）列出所有有 cookie 的域
  listDomains(): Promise<Array<{ domain: string; count: number; session: number }>> {
    return new Promise((resolve) => {
      if (!this.extensionSocket || !this.connected) {
        resolve([]);
        return;
      }
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        this.listWaiters.delete(requestId);
        resolve([]);
      }, 15000);
      this.listWaiters.set(requestId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      this.send(this.extensionSocket, { type: "list.domains", requestId });
    });
  }

  addListener(listener: (state: LoginBridgeStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getStatus(): LoginBridgeStatus {
    return {
      listening: Boolean(this.server?.listening),
      port: this.port,
      connected: this.connected,
      fixedDomains: this.fixedDomains,
      authorizedDomains: Array.from(this.authorizedDomains),
      states: Array.from(this.states.values()),
    };
  }

  authorizeDomain(domain: string): string[] {
    const normalized = normalizeDomain(domain);
    if (normalized && !isLocalhostOrLoopback(normalized)) {
      this.authorizedDomains.add(normalized);
      if (this.extensionSocket && this.connected) {
        this.send(this.extensionSocket, { type: "authorize.domain", domain: normalized });
      }
    }
    this.emit();
    return Array.from(this.authorizedDomains);
  }

  getDomainState(domain: string): LoginBridgeDomainState | undefined {
    const normalized = normalizeDomain(domain);
    for (const d of this.fixedDomains) {
      if (domainMatches(normalized, d)) return this.states.get(d);
    }
    return this.states.get(normalized);
  }

  /**
   * 返回指定域最近一次快照的结构化 cookies（含 name/value/domain/path/secure/httpOnly/sameSite/expirationDate）。
   * 用于 BrowserView session 注入；无该域数据时返回空数组。
   */
  getDomainCookies(domain: string): LoginBridgeCookie[] {
    const normalized = normalizeDomain(domain);
    for (const d of this.fixedDomains) {
      if (domainMatches(normalized, d)) {
        return this.domainCookies.get(d) ?? [];
      }
    }
    return this.domainCookies.get(normalized) ?? [];
  }

  private emit(): void {
    const state = this.getStatus();
    for (const listener of this.listeners) listener(state);
  }

  stop(): void {
    this.stopHeartbeat();
    this.server?.close();
    this.server = null;
    try {
      this.extensionSocket?.destroy();
    } catch {
      // ignore
    }
    this.extensionSocket = null;
    for (const s of this.querySockets) {
      try { s.destroy(); } catch { /* ignore */ }
    }
    this.querySockets.clear();
    this.connected = false;
  }
}

function buildCookieUrl(domain: string, path: string, secure: boolean): string {
  const scheme = secure ? "https" : "http";
  const host = domain.startsWith(".") ? domain.substring(1) : domain;
  return `${scheme}://${host}${path || "/"}`;
}
