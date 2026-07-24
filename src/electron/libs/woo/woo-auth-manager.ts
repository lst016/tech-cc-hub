import { safeStorage } from "electron";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { loadGlobalRuntimeConfig } from "../config-store.js";

type WooRuntimeEnv = Record<string, unknown>;

export type WooAuthConfig = {
  baseUrl: string;
  projectId: string;
};

// Desktop OAuth clients cannot keep a client secret. These public deployment
// identifiers are packaged so a fresh install can start the hosted login flow;
// controlled runtime config can still replace the pair for another deployment.
export const DEFAULT_WOO_AUTH_CONFIG = Object.freeze({
  baseUrl: "https://iaccount.hwlnk.com",
  projectId: "4ca11f5f21214dd2970ab5ad4b984431",
});

type WooTokenInfo = {
  universalUserId: string;
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAt?: string;
  refreshExpiresAt?: string;
};

type WooUser = {
  universalUserId: string;
  realName?: string;
  userHandle?: string;
  userEmail?: string;
  avatarUrl?: string;
  ifEnabled?: boolean;
};

export type WooAuthState = {
  status: "anonymous" | "authenticated";
  user: WooUser | null;
  hasStoredSession: boolean;
  challenges: string[];
  loginMethods: {
    password: boolean;
    email: boolean;
    thirdParty: boolean;
  } | null;
  error?: string;
};

type StoredWooSession = {
  tokenInfo: WooTokenInfo;
  challenges: string[];
};

const STORE_FILE_NAME = "woo-auth-session.bin";
const THIRD_PARTY_LOGIN_TIMEOUT_MS = 3 * 60 * 1000;
const THIRD_PARTY_POLL_INTERVAL_MS = 1000;

// 主动刷新：access token 寿命通常 30min。检查间隔 5min，到期前 5min 主动刷新，
// 保证 SSE header 注入的 token 始终新鲜。失败则清会话（被动刷新兜底仍保留）。
const REFRESH_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const REFRESH_LEAD_TIME_MS = 5 * 60 * 1000;
const REFRESH_RETRY_INTERVAL_MS = 60 * 1000;

export type WooAuthCredentials = {
  universalUserId: string;
  accessToken: string;
  /** token 版本号：每次刷新自增。runner 据此判断 SSE header 是否需要重建连接。 */
  version: number;
};

export type WooAuthChangeListener = (credentials: WooAuthCredentials | null) => void;

type ThirdPartyLoginOptions = {
  timeoutMs?: number;
  pollIntervalMs?: number;
};

class WooRequestError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
    readonly code?: number,
  ) {
    super(message);
    this.name = "WooRequestError";
  }
}

class WooSessionInvalidError extends Error {
  constructor(cause: unknown) {
    super("Woo 登录凭据已失效。", { cause });
    this.name = "WooSessionInvalidError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function resolveWooAuthConfig(runtime: unknown): WooAuthConfig {
  const env = asRecord(asRecord(runtime)?.env) as WooRuntimeEnv | null;
  const baseUrl = typeof env?.WOO_BASE_URL === "string" ? env.WOO_BASE_URL.trim().replace(/\/$/, "") : "";
  const projectId = typeof env?.WOO_CLIENT_ID === "string" ? env.WOO_CLIENT_ID.trim() : "";
  if (!baseUrl && !projectId) {
    return { ...DEFAULT_WOO_AUTH_CONFIG };
  }
  if (!baseUrl || !projectId) {
    throw new Error("Woo 登录尚未配置。请在受控运行时配置中设置 WOO_BASE_URL 与 WOO_CLIENT_ID。");
  }
  return { baseUrl, projectId };
}

function getRuntimeConfig(): WooAuthConfig {
  return resolveWooAuthConfig(loadGlobalRuntimeConfig());
}

function unwrapResponse(payload: unknown): unknown {
  const record = asRecord(payload);
  if (!record || !("code" in record)) return payload;
  if (record.code !== 0) {
    throw new WooRequestError(
      typeof record.message === "string" ? record.message : "Woo 请求失败",
      undefined,
      typeof record.code === "number" ? record.code : undefined,
    );
  }
  return record.data;
}

function isAuthenticationRejected(error: unknown): boolean {
  return error instanceof WooRequestError
    && error.httpStatus === 401;
}

function isExpiredAccessToken(error: unknown): boolean {
  return error instanceof WooRequestError
    && error.httpStatus === 401
    && error.code === 10000;
}

/** access token 是否在 lead time 内即将过期或已过期，需要主动刷新。 */
function shouldRefreshSoon(expiresAt?: string): boolean {
  if (!expiresAt) return true; // 无过期时间，保守刷新
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return true;
  return expiry - Date.now() <= REFRESH_LEAD_TIME_MS;
}

function logOrFallback(fn: () => void): void {
  try { fn(); } catch { /* console 可能不可用 */ }
}

function normalizeTokenInfo(payload: unknown): WooTokenInfo {
  const record = asRecord(payload);
  if (!record || typeof record.accessToken !== "string" || !record.accessToken.trim()) {
    throw new Error("Woo 登录未返回 accessToken。");
  }
  return {
    universalUserId: typeof record.universalUserId === "string" ? record.universalUserId : "",
    accessToken: record.accessToken,
    refreshToken: typeof record.refreshToken === "string" ? record.refreshToken : "",
    tokenType: typeof record.tokenType === "string" && record.tokenType ? record.tokenType : "Bearer",
    expiresAt: typeof record.expiresAt === "string" ? record.expiresAt : undefined,
    refreshExpiresAt: typeof record.refreshExpiresAt === "string" ? record.refreshExpiresAt : undefined,
  };
}

function normalizeChallenges(payload: unknown): string[] {
  const record = asRecord(payload);
  const challenges = record?.authChallenges;
  return Array.isArray(challenges) ? challenges.filter((item): item is string => typeof item === "string") : [];
}

function wait(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export class WooAuthManager {
  private state: WooAuthState = {
    status: "anonymous",
    user: null,
    hasStoredSession: false,
    challenges: [],
    loginMethods: null,
  };
  private restorePromise: Promise<WooAuthState> | null = null;
  private restoreAttempted = false;
  private credentialsVersion = 0;
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshInProgress: Promise<WooAuthCredentials | null> | null = null;
  private readonly listeners = new Set<WooAuthChangeListener>();

  constructor(
    private readonly userDataPath: string,
    private readonly resolveRuntimeConfig: () => WooAuthConfig = getRuntimeConfig,
  ) {}

  getState(): WooAuthState {
    return this.state;
  }

  /**
   * 读取当前登录凭据（供 SSE/HTTP header 注入用）。不触发网络请求，不进大模型上下文。
   * 返回的 accessToken 可能即将过期；主动刷新定时器负责提前换新。
   * 未登录或无可用 token 返回 null。
   */
  getCredentials(): WooAuthCredentials | null {
    if (this.state.status !== "authenticated") return null;
    const session = this.readSession();
    if (!session?.tokenInfo.accessToken) return null;
    const universalUserId = session.tokenInfo.universalUserId
      || this.state.user?.universalUserId
      || "";
    if (!universalUserId) return null;
    return {
      universalUserId,
      accessToken: session.tokenInfo.accessToken,
      version: this.credentialsVersion,
    };
  }

  /** 订阅凭据变化（登录/登出/刷新）。runner 用它在 token 版本变化时重建 woo-authed 连接。 */
  addCredentialsListener(listener: WooAuthChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyCredentialsChanged(): void {
    const credentials = this.getCredentials();
    for (const listener of this.listeners) {
      try { listener(credentials); } catch { /* listener 故障不影响主流程 */ }
    }
  }

  /**
   * 启动主动刷新定时器。access token 到期前 5min 主动 refresh，保证注入到 SSE header
   * 的 token 始终新鲜。失败则下次 tick 重试（间隔 REFRESH_RETRY_INTERVAL_MS）。
   */
  startRefreshTimer(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setInterval(() => { void this.tickRefresh(); }, REFRESH_CHECK_INTERVAL_MS);
    // 首次启动后立即检查一次，避免刚启动就快过期的 token 拖到下一个 tick。
    void this.tickRefresh();
  }

  stopRefreshTimer(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private async tickRefresh(): Promise<void> {
    if (this.state.status !== "authenticated") return;
    const session = this.readSession();
    if (!session?.tokenInfo.accessToken) return;
    if (!shouldRefreshSoon(session.tokenInfo.expiresAt)) return;

    try {
      await this.refreshCredentialsNow();
    } catch (error) {
      logOrFallback(() => console.warn("[woo-refresh] tick failed", error));
    }
  }

  /**
   * 立即刷新凭据（提前续期）。并发去重，避免登录/刷新/定时器同时触发重复 refresh。
   * 刷新成功后 version 自增并通知监听者，runner 据此重建 SSE 连接注入新 token。
   * 失败按 SessionInvalid 处理：清会话 + 通知 null（被动 401 兜底仍保留在 completeSession）。
   */
  async refreshCredentialsNow(): Promise<WooAuthCredentials | null> {
    if (this.refreshInProgress) return await this.refreshInProgress;
    this.refreshInProgress = (async () => {
      const session = this.readSession();
      if (!session?.tokenInfo.accessToken) return null;
      const config = getRuntimeConfig();
      try {
        const refreshed = await this.refreshSession(session, config);
        this.writeSession(refreshed);
        this.credentialsVersion += 1;
        this.state = {
          ...this.state,
          status: "authenticated",
          hasStoredSession: true,
          challenges: refreshed.challenges,
        };
        this.notifyCredentialsChanged();
        return this.getCredentials();
      } catch (error) {
        if (error instanceof WooSessionInvalidError || isAuthenticationRejected(error)) {
          this.clearStoredSession();
          this.state = {
            ...this.state,
            status: "anonymous",
            user: null,
            hasStoredSession: false,
            challenges: [],
            error: "Woo 登录已失效，请重新登录。",
          };
          this.notifyCredentialsChanged();
          return null;
        }
        throw error;
      }
    })();
    try {
      return await this.refreshInProgress;
    } finally {
      this.refreshInProgress = null;
    }
  }

  async getRestoredState(): Promise<WooAuthState> {
    if (this.restorePromise) return await this.restorePromise;
    if (!this.restoreAttempted) return await this.restore();
    return this.state;
  }

  async getLoginMethods(): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    const response = await this.request(`${config.baseUrl}/api/v1/auth/config?clientId=${encodeURIComponent(config.projectId)}&continueUrl=${encodeURIComponent("tech-cc-hub://woo/auth/callback")}`);
    const data = asRecord(unwrapResponse(response));
    this.state = {
      ...this.state,
      loginMethods: {
        password: data?.ifPwd === true,
        email: data?.ifMail === true,
        thirdParty: data?.ifThirdParty === true,
      },
      error: undefined,
    };
    return this.state;
  }

  async loginWithPassword(input: { userName: string; password: string }): Promise<WooAuthState> {
    const result = await this.requestLogin("/api/v1/auth/login/password", input);
    return await this.completeLogin(result);
  }

  async sendEmailCode(input: { mail: string }): Promise<void> {
    const config = this.resolveRuntimeConfig();
    await this.request(`${config.baseUrl}/api/v1/auth/login/email/code`, {
      method: "POST",
      body: { mail: input.mail, projectId: config.projectId },
    });
  }

  async loginWithEmail(input: { mail: string; code: string }): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    const result = await this.requestLogin("/api/v1/auth/login/email", {
      mail: input.mail,
      code: input.code,
      projectId: config.projectId,
    });
    return await this.completeLogin(result);
  }

  async loginWithThirdParty(
    openExternal: (url: string) => Promise<void>,
    options: ThirdPartyLoginOptions = {},
  ): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    const generated = asRecord(unwrapResponse(await this.request(`${config.baseUrl}/api/v1/auth/challenge/generate`, {
      method: "POST",
      body: {},
    })));
    const challengeCode = typeof generated?.challengeCode === "string" ? generated.challengeCode.trim() : "";
    const challengeSecret = typeof generated?.challengeSecret === "string" ? generated.challengeSecret.trim() : "";
    if (!challengeCode || !challengeSecret) {
      throw new Error("Woo 未返回第三方登录挑战，请稍后重试。");
    }

    const loginUrl = new URL("/login", `${config.baseUrl}/`);
    loginUrl.searchParams.set("popup", "true");
    loginUrl.searchParams.set("challengeCode", challengeCode);
    await openExternal(loginUrl.toString());

    const timeoutMs = Math.max(1, options.timeoutMs ?? THIRD_PARTY_LOGIN_TIMEOUT_MS);
    const pollIntervalMs = Math.max(0, options.pollIntervalMs ?? THIRD_PARTY_POLL_INTERVAL_MS);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await wait(pollIntervalMs);
      const pollUrl = new URL("/api/v1/auth/challenge/poll", `${config.baseUrl}/`);
      pollUrl.searchParams.set("challengeCode", challengeCode);
      pollUrl.searchParams.set("challengeSecret", challengeSecret);
      const result = asRecord(unwrapResponse(await this.request(pollUrl.toString())));
      if (result?.status === "success" && result.tokenInfo) {
        return await this.completeLogin(result);
      }
      if (result?.status === "fail") {
        throw new Error(typeof result.message === "string" ? result.message : "Woo 第三方登录失败，请重试。");
      }
    }
    throw new Error("Woo 第三方登录已超时，请重新登录。");
  }

  async restore(): Promise<WooAuthState> {
    if (this.restorePromise) return await this.restorePromise;

    const restorePromise = this.restoreStoredSession();
    this.restorePromise = restorePromise;
    try {
      return await restorePromise;
    } finally {
      if (this.restorePromise === restorePromise) {
        this.restorePromise = null;
      }
      this.restoreAttempted = true;
    }
  }

  private async restoreStoredSession(): Promise<WooAuthState> {
    const session = this.readSession();
    if (!session) return this.state;
    try {
      return await this.completeSession(session);
    } catch (error) {
      if (error instanceof WooSessionInvalidError || isAuthenticationRejected(error)) {
        this.clearStoredSession();
        this.state = {
          ...this.state,
          status: "anonymous",
          user: null,
          hasStoredSession: false,
          challenges: [],
          error: "Woo 登录已失效，请重新登录。",
        };
        return this.state;
      }

      this.state = {
        ...this.state,
        status: "anonymous",
        user: null,
        hasStoredSession: true,
        challenges: session.challenges,
        error: "暂时无法恢复 Woo 登录，请检查网络后重试。",
      };
      return this.state;
    }
  }

  async logout(): Promise<WooAuthState> {
    const session = this.readSession();
    if (session) {
      try {
        const config = this.resolveRuntimeConfig();
        await this.request(`${config.baseUrl}/api/v1/auth/logout`, {
          method: "POST",
          token: session.tokenInfo.accessToken,
        });
      } catch {
        // Local credentials must be removed even when the remote logout request fails.
      }
    }
    this.clearStoredSession();
    this.stopRefreshTimer();
    this.credentialsVersion += 1;
    this.state = {
      status: "anonymous",
      user: null,
      hasStoredSession: false,
      challenges: [],
      loginMethods: this.state.loginMethods,
    };
    this.notifyCredentialsChanged();
    return this.state;
  }

  private async requestLogin(path: string, body: Record<string, string>): Promise<unknown> {
    const config = this.resolveRuntimeConfig();
    const response = await this.request(`${config.baseUrl}${path}`, { method: "POST", body });
    return unwrapResponse(response);
  }

  private async completeLogin(payload: unknown): Promise<WooAuthState> {
    const record = asRecord(payload);
    const tokenInfo = normalizeTokenInfo(record?.tokenInfo ?? payload);
    const state = await this.completeSession({ tokenInfo, challenges: normalizeChallenges(payload) });
    this.credentialsVersion += 1;
    this.startRefreshTimer();
    this.notifyCredentialsChanged();
    return state;
  }

  private async completeSession(session: StoredWooSession): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    let activeSession = session;
    let response: unknown;
    try {
      response = await this.request(`${config.baseUrl}/api/v1/account/current`, {
        token: activeSession.tokenInfo.accessToken,
      });
    } catch (error) {
      if (!isExpiredAccessToken(error)) throw error;
      activeSession = await this.refreshSession(activeSession, config);
      try {
        response = await this.request(`${config.baseUrl}/api/v1/account/current`, {
          token: activeSession.tokenInfo.accessToken,
        });
      } catch (retryError) {
        if (isAuthenticationRejected(retryError)) {
          throw new WooSessionInvalidError(retryError);
        }
        throw retryError;
      }
    }
    const user = asRecord(unwrapResponse(response));
    if (!user || typeof user.universalUserId !== "string") {
      throw new Error("Woo 未返回当前用户信息。");
    }
    this.writeSession(activeSession);
    this.state = {
      status: "authenticated",
      user: {
        universalUserId: user.universalUserId,
        realName: typeof user.realName === "string" ? user.realName : undefined,
        userHandle: typeof user.userHandle === "string" ? user.userHandle : undefined,
        userEmail: typeof user.userEmail === "string" ? user.userEmail : undefined,
        avatarUrl: typeof user.avatarUrl === "string" ? user.avatarUrl : undefined,
        ifEnabled: typeof user.ifEnabled === "boolean" ? user.ifEnabled : undefined,
      },
      hasStoredSession: true,
      challenges: activeSession.challenges,
      loginMethods: this.state.loginMethods,
    };
    return this.state;
  }

  private async refreshSession(session: StoredWooSession, config: WooAuthConfig): Promise<StoredWooSession> {
    const refreshToken = session.tokenInfo.refreshToken.trim();
    if (!refreshToken) {
      throw new WooSessionInvalidError(new Error("Woo 登录未返回 refresh token。"));
    }

    let response: unknown;
    try {
      response = await this.request(`${config.baseUrl}/api/v1/auth/token/refresh`, {
        method: "POST",
        token: refreshToken,
      });
    } catch (error) {
      if (isAuthenticationRejected(error)) {
        throw new WooSessionInvalidError(error);
      }
      throw error;
    }

    const refreshed = normalizeTokenInfo(unwrapResponse(response));
    return {
      ...session,
      tokenInfo: {
        ...refreshed,
        universalUserId: refreshed.universalUserId || session.tokenInfo.universalUserId,
        refreshToken: refreshed.refreshToken || session.tokenInfo.refreshToken,
      },
    };
  }

  private async request(url: string, options: { method?: "POST"; body?: Record<string, string>; token?: string } = {}): Promise<unknown> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.body) headers["content-type"] = "application/json";
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const record = asRecord(payload);
      throw new WooRequestError(
        typeof record?.message === "string" ? record.message : `Woo 请求失败（HTTP ${response.status}）。`,
        response.status,
        typeof record?.code === "number" ? record.code : undefined,
      );
    }
    return payload;
  }

  private getStorePath(): string {
    return join(this.userDataPath, STORE_FILE_NAME);
  }

  private readSession(): StoredWooSession | null {
    try {
      const path = this.getStorePath();
      if (!existsSync(path) || !safeStorage.isEncryptionAvailable()) return null;
      const encrypted = readFileSync(path, "utf8");
      const decoded = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
      const parsed = JSON.parse(decoded) as StoredWooSession;
      return parsed?.tokenInfo?.accessToken ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeSession(session: StoredWooSession): void {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("当前系统不支持安全存储，无法保存 Woo 登录会话。");
    }
    const encrypted = safeStorage.encryptString(JSON.stringify(session));
    writeFileSync(this.getStorePath(), encrypted.toString("base64"), "utf8");
  }

  private clearStoredSession(): void {
    const path = this.getStorePath();
    if (existsSync(path)) unlinkSync(path);
  }
}
